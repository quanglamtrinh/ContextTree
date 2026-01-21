#!/usr/bin/env node
/**
 * Context Git MCP Server
 * 
 * This server exposes Context Git functionality via the Model Context Protocol.
 * Claude/Antigravity can connect to this server to access conversation context,
 * create commits, manage modules, and more.
 * 
 * Usage: npx tsx mcp-server/index.ts [project-path]
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListResourcesRequestSchema,
    ListToolsRequestSchema,
    ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';

// Get project path from args or use current directory
const projectPath = process.argv[2] || process.cwd();
const dbPath = path.join(projectPath, '.chattree', 'graph.db');

// Initialize database connection
let db: Database.Database | null = null;

function getDb(): Database.Database {
    if (!db) {
        if (!fs.existsSync(dbPath)) {
            throw new Error(`Context Git not initialized. Run 'ctx init' first. Path: ${dbPath}`);
        }
        db = new Database(dbPath);
    }
    return db;
}

// Helper functions
function getCurrentBranch(): string {
    const row = getDb().prepare("SELECT value FROM config WHERE key = 'current_branch'").get() as { value: string } | undefined;
    return row?.value || 'main';
}

function getHeadCommit(): string {
    const row = getDb().prepare("SELECT commit_id FROM refs WHERE name = 'HEAD'").get() as { commit_id: string } | undefined;
    return row?.commit_id || '';
}

function getCommitHistory(limit: number = 20): any[] {
    const head = getHeadCommit();
    if (!head) return [];

    const commits: any[] = [];
    let current: string | null = head;

    while (current && commits.length < limit) {
        const commit = getDb().prepare(
            "SELECT id, message, created_at FROM commits WHERE id = ?"
        ).get(current) as { id: string; message: string; created_at: string } | undefined;

        if (!commit) break;
        commits.push(commit);

        const parent = getDb().prepare(
            "SELECT parent_id FROM commit_parents WHERE commit_id = ? LIMIT 1"
        ).get(current) as { parent_id: string } | undefined;

        current = parent?.parent_id || null;
    }

    return commits;
}

function getMessages(commitId: string): any[] {
    return getDb().prepare(
        "SELECT role, content FROM messages WHERE commit_id = ? ORDER BY created_at"
    ).all(commitId);
}

function getModules(): any[] {
    return getDb().prepare(
        "SELECT id, name, type, scope FROM modules"
    ).all();
}

function getModuleContent(moduleId: string): string {
    const row = getDb().prepare(
        "SELECT content FROM module_revisions WHERE module_id = ? ORDER BY created_at DESC LIMIT 1"
    ).get(moduleId) as { content: string } | undefined;
    return row?.content || '';
}

function buildContextPack(): string {
    const branch = getCurrentBranch();
    const head = getHeadCommit();
    const commits = getCommitHistory(20);

    let context = `# Context Git Pack\n\n`;
    context += `Branch: ${branch}\n`;
    context += `HEAD: ${head.slice(0, 8)}\n`;
    context += `Commits: ${commits.length}\n\n`;

    // Add modules
    const modules = getModules();
    if (modules.length > 0) {
        context += `## Active Modules\n\n`;
        for (const m of modules) {
            const content = getModuleContent(m.id);
            context += `### [${m.type.toUpperCase()}] ${m.name}\n`;
            context += content + '\n\n';
        }
    }

    // Add recent messages
    context += `## Recent Conversation\n\n`;
    for (const commit of commits.slice(0, 5)) {
        const messages = getMessages(commit.id);
        for (const msg of messages) {
            context += `**${msg.role}**: ${msg.content}\n\n`;
        }
    }

    return context;
}

// Create MCP Server
const server = new Server(
    {
        name: 'context-git',
        version: '0.1.0',
    },
    {
        capabilities: {
            resources: {},
            tools: {},
        },
    }
);

// List available resources
server.setRequestHandler(ListResourcesRequestSchema, async () => {
    return {
        resources: [
            {
                uri: 'context://current',
                name: 'Current Context Pack',
                description: 'Full context including modules and recent conversation',
                mimeType: 'text/markdown',
            },
            {
                uri: 'context://modules',
                name: 'Active Modules',
                description: 'All active context modules',
                mimeType: 'application/json',
            },
            {
                uri: 'context://history',
                name: 'Commit History',
                description: 'Recent commit history',
                mimeType: 'application/json',
            },
            {
                uri: 'context://status',
                name: 'Project Status',
                description: 'Current branch and HEAD information',
                mimeType: 'application/json',
            },
        ],
    };
});

// Read resource content
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;

    try {
        if (uri === 'context://current') {
            return {
                contents: [
                    {
                        uri,
                        mimeType: 'text/markdown',
                        text: buildContextPack(),
                    },
                ],
            };
        }

        if (uri === 'context://modules') {
            const modules = getModules().map(m => ({
                ...m,
                content: getModuleContent(m.id),
            }));
            return {
                contents: [
                    {
                        uri,
                        mimeType: 'application/json',
                        text: JSON.stringify(modules, null, 2),
                    },
                ],
            };
        }

        if (uri === 'context://history') {
            const history = getCommitHistory(20);
            return {
                contents: [
                    {
                        uri,
                        mimeType: 'application/json',
                        text: JSON.stringify(history, null, 2),
                    },
                ],
            };
        }

        if (uri === 'context://status') {
            const status = {
                branch: getCurrentBranch(),
                head: getHeadCommit(),
                projectPath,
            };
            return {
                contents: [
                    {
                        uri,
                        mimeType: 'application/json',
                        text: JSON.stringify(status, null, 2),
                    },
                ],
            };
        }

        throw new Error(`Unknown resource: ${uri}`);
    } catch (error) {
        throw new Error(`Failed to read resource: ${error}`);
    }
});

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'get_context',
                description: 'Get the current context pack with modules and conversation history',
                inputSchema: {
                    type: 'object',
                    properties: {},
                },
            },
            {
                name: 'list_branches',
                description: 'List all branches in the context repository',
                inputSchema: {
                    type: 'object',
                    properties: {},
                },
            },
            {
                name: 'switch_branch',
                description: 'Switch to a different branch',
                inputSchema: {
                    type: 'object',
                    properties: {
                        branch: {
                            type: 'string',
                            description: 'Branch name to switch to',
                        },
                    },
                    required: ['branch'],
                },
            },
            {
                name: 'create_checkpoint',
                description: 'Create a summary checkpoint at current HEAD',
                inputSchema: {
                    type: 'object',
                    properties: {
                        summary: {
                            type: 'string',
                            description: 'Summary of the conversation so far',
                        },
                    },
                    required: ['summary'],
                },
            },
        ],
    };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
        if (name === 'get_context') {
            const context = buildContextPack();
            return {
                content: [{ type: 'text', text: context }],
            };
        }

        if (name === 'list_branches') {
            const branches = getDb().prepare(
                "SELECT name, commit_id FROM refs WHERE ref_type = 'branch'"
            ).all();
            return {
                content: [{ type: 'text', text: JSON.stringify(branches, null, 2) }],
            };
        }

        if (name === 'switch_branch') {
            const branch = (args as any).branch;
            const ref = getDb().prepare(
                "SELECT commit_id FROM refs WHERE name = ? AND ref_type = 'branch'"
            ).get(branch) as { commit_id: string } | undefined;

            if (!ref) {
                throw new Error(`Branch '${branch}' not found`);
            }

            getDb().prepare("UPDATE refs SET commit_id = ? WHERE name = 'HEAD'").run(ref.commit_id);
            getDb().prepare("UPDATE config SET value = ? WHERE key = 'current_branch'").run(branch);

            return {
                content: [{ type: 'text', text: `Switched to branch '${branch}'` }],
            };
        }

        if (name === 'create_checkpoint') {
            const summary = (args as any).summary;
            const id = crypto.randomUUID();
            const head = getHeadCommit();
            const now = Date.now();

            getDb().prepare(
                "INSERT INTO summaries (id, commit_id, content, summarized_range, created_at) VALUES (?, ?, ?, ?, ?)"
            ).run(id, head, summary, '{}', now.toString());

            return {
                content: [{ type: 'text', text: `Created checkpoint ${id.slice(0, 8)}` }],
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

// Run server
async function main() {
    console.error(`Context Git MCP Server starting...`);
    console.error(`Project path: ${projectPath}`);
    console.error(`Database: ${dbPath}`);

    const transport = new StdioServerTransport();
    await server.connect(transport);

    console.error('Server connected and ready');
}

main().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
});
