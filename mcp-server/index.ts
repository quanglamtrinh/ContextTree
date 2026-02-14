#!/usr/bin/env node
/**
 * Tree Brain MCP Server — V3 Unified Pipeline
 * 
 * Tools:
 * 1. get_prompt_preamble  — READ:  Record-keyed PreambleV3
 * 2. commit_node_update   — WRITE: v1 delta → v3 state → diff → persist
 * 3. healthcheck          — System health
 * 
 * Usage: npx tsx mcp-server/index.ts [project-path]
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import * as path from 'path';
import * as fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';

// V3 imports
import { StateStorage } from './src/state-storage';
import { ToolHandlersV3 } from './src/tools-v3';

// Get base project path from args or use current directory
const baseProjectPath = path.resolve(process.argv[2] || process.cwd());
const projectsDir = path.resolve(baseProjectPath, 'projects');
const WS_PORT = Number(process.env.TREE_WS_PORT || '9876');

let wss: WebSocketServer | null = null;
const wsClients = new Set<WebSocket>();
const wsClientProjectRoots = new Map<WebSocket, string>();

interface ProjectRuntime {
    projectRoot: string;
    storage: StateStorage;
    toolHandlersV3: ToolHandlersV3;
}

const runtimes = new Map<string, ProjectRuntime>();
let defaultRuntime: ProjectRuntime | null = null;

function normalizePathForCompare(value: string): string {
    return path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
}

function isAllowedProjectRoot(resolvedPath: string): boolean {
    const resolvedNorm = normalizePathForCompare(resolvedPath);
    const baseNorm = normalizePathForCompare(baseProjectPath);
    const projectsNorm = normalizePathForCompare(projectsDir);
    const projectsPrefix = `${projectsNorm}${path.sep}`;

    return (
        resolvedNorm === baseNorm ||
        resolvedNorm === projectsNorm ||
        resolvedNorm.startsWith(projectsPrefix)
    );
}

function resolveProjectRoot(projectRoot?: string): string {
    if (!projectRoot || !projectRoot.trim()) {
        return baseProjectPath;
    }

    const resolved = path.resolve(projectRoot);
    if (!isAllowedProjectRoot(resolved)) {
        throw new Error(
            `project_root '${projectRoot}' is not allowed. Use '${baseProjectPath}' or a folder under '${projectsDir}'.`
        );
    }

    return resolved;
}

function getRequestedProjectRoot(args: unknown): string {
    if (!args || typeof args !== 'object') {
        return baseProjectPath;
    }
    const projectRoot = (args as { project_root?: unknown }).project_root;
    return resolveProjectRoot(typeof projectRoot === 'string' ? projectRoot : undefined);
}

function getProjectRootFromWsUrl(urlPath?: string): string {
    if (!urlPath) return baseProjectPath;

    try {
        const url = new URL(urlPath, `ws://localhost:${WS_PORT}`);
        return resolveProjectRoot(url.searchParams.get('project_root') ?? undefined);
    } catch {
        return baseProjectPath;
    }
}

async function getOrCreateRuntime(projectRoot: string): Promise<ProjectRuntime> {
    const normalized = normalizePathForCompare(projectRoot);
    const existing = runtimes.get(normalized);
    if (existing) {
        return existing;
    }

    console.error(`[Project] Initializing runtime for ${projectRoot}`);
    const storage = new StateStorage(projectRoot);
    await storage.init();

    const runtime: ProjectRuntime = {
        projectRoot,
        storage,
        toolHandlersV3: new ToolHandlersV3(storage),
    };

    runtimes.set(normalized, runtime);
    return runtime;
}

/**
 * Scan projects/ directory for available projects
 */
async function listProjects(): Promise<Array<{ name: string; path: string; hasTree: boolean }>> {
    const projects: Array<{ name: string; path: string; hasTree: boolean }> = [];

    // Always include the base project
    const baseHasTree = fs.existsSync(path.join(baseProjectPath, '.tree'));
    projects.push({ name: '(root)', path: baseProjectPath, hasTree: baseHasTree });

    // Scan projects/ directory
    try {
        const entries = await fs.promises.readdir(projectsDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory() && !entry.name.startsWith('.')) {
                const projPath = path.join(projectsDir, entry.name);
                const hasTree = fs.existsSync(path.join(projPath, '.tree'));
                projects.push({ name: entry.name, path: projPath, hasTree });
            }
        }
    } catch {
        // projects/ dir doesn't exist yet
    }

    return projects;
}

// =============================================================================
// WebSocket Server
// =============================================================================
function initWebSocket() {
    try {
        wss = new WebSocketServer({ port: WS_PORT });
    } catch (err) {
        console.error(`[WS] Failed to bind port ${WS_PORT}. Continuing without WebSocket sync.`);
        console.error(err);
        wss = null;
        return;
    }

    console.error(`WebSocket server started on port ${WS_PORT}`);
    wss.on('error', (err) => {
        console.error('[WS] Server error:', err);
    });

    wss.on('connection', async (ws, req) => {
        const projectRoot = getProjectRootFromWsUrl(req.url);
        console.error(`Frontend client connected (project_root=${projectRoot})`);
        wsClients.add(ws);
        wsClientProjectRoots.set(ws, projectRoot);

        // Send initial tree sync
        try {
            const runtime = await getOrCreateRuntime(projectRoot);
            const nodes = await runtime.storage.getAllNodes();
            const branches = await runtime.storage.getAllBranches();
            const head = await runtime.storage.readHEAD('main');

            ws.send(JSON.stringify({
                type: 'tree_sync',
                project_root: projectRoot,
                nodes,
                branches,
                head,
            }));
            console.error(`[WS] Sent tree_sync (${projectRoot}): ${nodes.length} nodes`);
        } catch (err) {
            console.error('[WS] Failed to send tree_sync:', err);
        }

        // Handle incoming messages from frontend
        ws.on('message', async (raw) => {
            try {
                const msg = JSON.parse(raw.toString());

                if (msg.type === 'list_projects') {
                    const projects = await listProjects();
                    ws.send(JSON.stringify({ type: 'projects_list', projects }));
                }

                if (msg.type === 'switch_project' && msg.project_root) {
                    const newRoot = resolveProjectRoot(msg.project_root);
                    wsClientProjectRoots.set(ws, newRoot);
                    console.error(`[WS] Client switched to project: ${newRoot}`);

                    // Send tree_sync for the new project
                    const runtime = await getOrCreateRuntime(newRoot);
                    const nodes = await runtime.storage.getAllNodes();
                    const branches = await runtime.storage.getAllBranches();
                    const head = await runtime.storage.readHEAD('main');

                    ws.send(JSON.stringify({
                        type: 'tree_sync',
                        project_root: newRoot,
                        nodes,
                        branches,
                        head,
                    }));
                }
            } catch (err) {
                console.error('[WS] Failed to handle message:', err);
            }
        });

        ws.on('close', () => {
            wsClients.delete(ws);
            wsClientProjectRoots.delete(ws);
            console.error('Frontend client disconnected');
        });

        ws.on('error', (err) => {
            console.error('WebSocket error:', err);
            wsClients.delete(ws);
            wsClientProjectRoots.delete(ws);
        });
    });
}

function broadcast(event: { type: string;[key: string]: unknown }) {
    const message = JSON.stringify(event);
    const projectRoot = typeof event.project_root === 'string' ? event.project_root : null;

    for (const client of wsClients) {
        const clientProjectRoot = wsClientProjectRoots.get(client);
        const sameProject = !projectRoot || projectRoot === clientProjectRoot;

        if (client.readyState === WebSocket.OPEN && sameProject) {
            client.send(message);
        }
    }
}

// =============================================================================
// MCP Server Setup
// =============================================================================
const server = new Server(
    {
        name: 'tree-brain',
        version: '3.0.0',
    },
    {
        capabilities: {
            tools: {},
        },
    }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'get_prompt_preamble',
                description: `READ phase: Get the Record-keyed context preamble for the current HEAD node.

Call this FIRST before answering any user message.
Returns PreambleV3 with:
- intent, truths (Record), constraints (Record)
- blockers_open (Record), resolved_blockers_count
- investigations_open, implementation_map_active
- pointers (Record keyed by path)
- change_log (top 3 recent changes)

node_id in response = expected_parent_id for commit.`,
                inputSchema: {
                    type: 'object',
                    properties: {
                        branch: {
                            type: 'string',
                            description: 'Branch name (default: main)',
                        },
                        project_root: {
                            type: 'string',
                            description: `Absolute target project root. Must be '${baseProjectPath}' or under '${projectsDir}'.`,
                        },
                    },
                },
            },
            {
                name: 'commit_node_update',
                description: `WRITE phase: Commit delta with Record-keyed diff computation.

Call this AFTER answering to save your snapshot and update context state.
Accepts v1 delta_packet format. Server converts to v3 internally:
- facts_add → truths[fact.<slug>]
- decisions_add → truths[decision.<slug>]
- uncertainties → investigations (server IDs)
- files_touched_add → pointers[file:<path>]

Computes NodeChangeSummary (Added/Changed) for UI display.
Returns node_id of new node.

Required fields in delta_packet:
- title: Verb-first concise description (e.g. "Add WS sync on connect")
- summary: Brief summary of the exchange

Optional:
- beliefs, assumptions, uncertainties, confidence, next_actions
- goal_update, facts_add, decisions_add, constraints_add, files_touched_add`,
                inputSchema: {
                    type: 'object',
                    properties: {
                        turn_id: {
                            type: 'string',
                            description: 'REQUIRED: Stable ID for this turn — hash(user_message). MUST be same on retry.',
                        },
                        expected_parent_id: {
                            type: 'string',
                            description: 'REQUIRED: node_id from get_prompt_preamble response.',
                        },
                        branch: {
                            type: 'string',
                            description: 'Branch name (default: main)',
                        },
                        project_root: {
                            type: 'string',
                            description: `Absolute target project root. Must be '${baseProjectPath}' or under '${projectsDir}'.`,
                        },
                        delta_packet: {
                            type: 'object',
                            description: 'Delta packet with snapshot and state updates',
                            properties: {
                                title: { type: 'string' },
                                summary: { type: 'string' },
                                beliefs: { type: 'array', items: { type: 'string' } },
                                assumptions: { type: 'array', items: { type: 'string' } },
                                uncertainties: { type: 'array', items: { type: 'string' } },
                                confidence: { type: 'number', minimum: 0, maximum: 1 },
                                next_actions: { type: 'array', items: { type: 'string' } },
                                goal_update: { type: 'string', nullable: true },
                                constraints_add: { type: 'array', items: { type: 'string' } },
                                constraints_remove: { type: 'array', items: { type: 'string' } },
                                decisions_add: { type: 'array', items: { type: 'string' } },
                                decisions_remove: { type: 'array', items: { type: 'string' } },
                                facts_add: { type: 'array', items: { type: 'string' } },
                                facts_remove: { type: 'array', items: { type: 'string' } },
                                open_questions_add: { type: 'array', items: { type: 'string' } },
                                open_questions_remove: { type: 'array', items: { type: 'string' } },
                                files_touched_add: { type: 'array', items: { type: 'string' } },
                                files_touched_remove: { type: 'array', items: { type: 'string' } },
                            },
                            required: ['title', 'summary'],
                        },
                    },
                    required: ['turn_id', 'expected_parent_id', 'delta_packet'],
                },
            },
            {
                name: 'healthcheck',
                description: 'Check Tree Brain health and version.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        project_root: {
                            type: 'string',
                            description: `Absolute target project root.`,
                        },
                    },
                },
            },
        ],
    };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
        if (!defaultRuntime) {
            throw new Error('Tree Brain not initialized');
        }

        const projectRoot = getRequestedProjectRoot(args);
        const runtime = await getOrCreateRuntime(projectRoot);

        if (name === 'get_prompt_preamble') {
            const result = await runtime.toolHandlersV3.getPromptPreambleV3(args);
            return {
                content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
                isError: !result.ok,
            };
        }

        if (name === 'commit_node_update') {
            const result = await runtime.toolHandlersV3.commitNodeUpdateV3(args);

            // Broadcast to frontend via WebSocket
            if (result.ok && !('skipped' in result) && 'node_id' in result && 'parent_id' in result && 'branch_rev' in result) {
                try {
                    const snapshot = await runtime.storage.readSnapshot(result.node_id);
                    const stateV3 = await runtime.storage.readStateV3(result.node_id);
                    const branch = (args as { branch?: string } | undefined)?.branch || 'main';

                    broadcast({
                        type: 'node_committed',
                        project_root: projectRoot,
                        node_id: result.node_id,
                        parent_id: result.parent_id,
                        branch,
                        title: snapshot?.title || 'Untitled',
                        rev: result.branch_rev,
                        snapshot: snapshot ? {
                            title: snapshot.title,
                            summary: snapshot.summary,
                            beliefs: snapshot.beliefs,
                            assumptions: snapshot.assumptions,
                            uncertainties: snapshot.uncertainties,
                        } : undefined,
                        state_v3: stateV3 ? {
                            intent: stateV3.intent,
                            truths: stateV3.truths,
                            constraints: stateV3.constraints,
                            blockers: stateV3.blockers,
                            investigations: stateV3.investigations,
                            implementation_map: stateV3.implementation_map,
                            pointers: stateV3.pointers,
                        } : undefined,
                    });
                } catch (wsErr) {
                    console.error('[WS] Failed to broadcast node_committed:', wsErr);
                }
            }

            return {
                content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
                isError: !result.ok,
            };
        }

        if (name === 'healthcheck') {
            const head = await runtime.storage.readHEAD('main');
            const branches = await runtime.storage.getAllBranches();
            const result = {
                ok: true,
                version: '3.0.0',
                pipeline: 'v3-record-keyed',
                project_root: projectRoot,
                head,
                branch_count: branches.length,
                tools: ['get_prompt_preamble', 'commit_node_update', 'healthcheck'],
            };
            return {
                content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            };
        }

        throw new Error(`Unknown tool: ${name}`);
    } catch (error) {
        return {
            content: [{ type: 'text', text: `Error: ${error}` }],
            isError: true,
        };
    }
});

// =============================================================================
// Main
// =============================================================================
async function main() {
    console.error(`Tree Brain MCP Server v3.0.0 (V3 Unified Pipeline) starting...`);
    console.error(`Base project path: ${baseProjectPath}`);
    console.error(`Projects directory: ${projectsDir}`);

    // Start WebSocket server for frontend real-time updates
    initWebSocket();

    // Initialize default storage/runtime
    console.error('Initializing default project runtime...');
    defaultRuntime = await getOrCreateRuntime(baseProjectPath);
    console.error('Default project runtime initialized');

    // Connect MCP transport
    const transport = new StdioServerTransport();
    await server.connect(transport);

    console.error('Server connected and ready');
}

main().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
});
