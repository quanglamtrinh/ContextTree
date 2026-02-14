/**
 * Tree Brain - State Storage Layer
 * 
 * Single source of truth for all .tree/ file operations.
 * All writes are atomic (temp file + rename).
 * 
 * Directory structure:
 * .tree/
 *   branches/<branch>/HEAD
 *   nodes/<node_id>.json
 *   states/<node_id>.json
 *   preambles/<node_id>.md
 *   snapshots/<node_id>.json
 *   locks/<name>.lock
 *   logs/audit.jsonl
 */

import * as fs from 'fs';
import * as path from 'path';
import { ulid } from 'ulid';
import {
    NodeMetadata,
    PromptState,
    ModelSnapshot,
    LIMITS,
    // V2 types
    BranchStore,
    BranchRef,
    EventLogEntry,
    RuntimeStateV2,
    UIDebugState,
    // V3 types
    RuntimeStateV3,
    NodeChangeSummary,
    PreambleV3,
} from './schemas';

// =============================================================================
// Constants
// =============================================================================
const TREE_DIR = '.tree';
const DIRS = {
    BRANCHES: 'branches',
    NODES: 'nodes',
    STATES: 'states',
    PREAMBLES: 'preambles',
    SNAPSHOTS: 'snapshots',
    LOCKS: 'locks',
    LOGS: 'logs',
    TURN_IDS: 'turn_ids',
    REFS: 'refs',           // V2: branch refs
    UI_DEBUG: 'ui_debug',   // V2: UI debug state (assumptions, etc.)
    DIFFS: 'diffs',         // V3: node change summaries
    INDEX: 'index',         // V3: idempotency index
    JOURNAL: 'journal',     // V3: commit journal
} as const;

const ROOT_NODE_ID = 'NODE_root';
const DEFAULT_BRANCH = 'main';
const LOCK_TIMEOUT_MS = 5000;
const LOCK_RETRY_MS = 50;

// =============================================================================
// StateStorage class
// =============================================================================
export class StateStorage {
    private repoRoot: string;
    private treeDir: string;
    private turnIdCache: Map<string, string> = new Map(); // turn_id -> node_id

    constructor(repoRoot: string) {
        this.repoRoot = repoRoot;
        this.treeDir = path.join(repoRoot, TREE_DIR);
    }

    // -------------------------------------------------------------------------
    // Initialization
    // -------------------------------------------------------------------------
    async init(): Promise<void> {
        // Create directory structure
        const dirs = [
            this.treeDir,
            path.join(this.treeDir, DIRS.BRANCHES, DEFAULT_BRANCH),
            path.join(this.treeDir, DIRS.NODES),
            path.join(this.treeDir, DIRS.STATES),
            path.join(this.treeDir, DIRS.PREAMBLES),
            path.join(this.treeDir, DIRS.SNAPSHOTS),
            path.join(this.treeDir, DIRS.LOCKS),
            path.join(this.treeDir, DIRS.LOGS),
            path.join(this.treeDir, DIRS.REFS),       // V2: branch refs
            path.join(this.treeDir, DIRS.UI_DEBUG),   // V2: UI debug state
            path.join(this.treeDir, DIRS.DIFFS),      // V3: diffs
            path.join(this.treeDir, DIRS.INDEX),      // V3: index
            path.join(this.treeDir, DIRS.JOURNAL),    // V3: journal
        ];

        for (const dir of dirs) {
            await fs.promises.mkdir(dir, { recursive: true });
        }

        // Load existing turn_ids from persistent storage
        await this.loadTurnIds();

        // Create root node if not exists
        if (!await this.nodeExists(ROOT_NODE_ID)) {
            await this.createRootNode();
        }
    }

    // -------------------------------------------------------------------------
    // Turn ID operations (idempotency)
    // -------------------------------------------------------------------------
    private turnIdsPath(): string {
        return path.join(this.treeDir, DIRS.LOGS, 'turn_ids.jsonl');
    }

    private async loadTurnIds(): Promise<void> {
        try {
            const content = await fs.promises.readFile(this.turnIdsPath(), 'utf-8');
            const lines = content.split('\n').filter(line => line.trim());
            for (const line of lines) {
                try {
                    const { turn_id, node_id } = JSON.parse(line);
                    if (turn_id && node_id) {
                        this.turnIdCache.set(turn_id, node_id);
                    }
                } catch {
                    // Skip malformed lines
                }
            }
            console.error(`[StateStorage] Loaded ${this.turnIdCache.size} turn_ids`);
        } catch {
            // File doesn't exist yet, that's fine
        }
    }

    async isCommitted(turnId: string): Promise<string | null> {
        return this.turnIdCache.get(turnId) || null;
    }

    async markCommitted(turnId: string, nodeId: string): Promise<void> {
        this.turnIdCache.set(turnId, nodeId);
        // Persist immediately (append-only, crash-safe)
        const line = JSON.stringify({
            turn_id: turnId,
            node_id: nodeId,
            ts: new Date().toISOString(),
        }) + '\n';
        await fs.promises.appendFile(this.turnIdsPath(), line);
    }

    private async createRootNode(): Promise<void> {
        const now = new Date().toISOString();

        // Create node metadata
        const node: NodeMetadata = {
            node_id: ROOT_NODE_ID,
            parent_node_id: null,
            branch: DEFAULT_BRANCH,
            rev: 0,
            created_at: now,
        };
        await this.writeNode(ROOT_NODE_ID, node);

        // Create empty state
        const state: PromptState = {
            node_id: ROOT_NODE_ID,
            goal: null,
            constraints: [],
            decisions: [],
            facts: [],
            open_questions: [],
            preferences: [],
            entities: [],
            files_touched: [],
            created_at: now,
            updated_at: now,
        };
        await this.writeState(ROOT_NODE_ID, state);

        // Create initial preamble
        const preamble = this.renderInitialPreamble();
        await this.writePreamble(ROOT_NODE_ID, preamble);

        // Set HEAD
        await this.writeHEAD(DEFAULT_BRANCH, ROOT_NODE_ID);
    }

    private renderInitialPreamble(): string {
        return `# Objective
Goal: Not defined yet

# Context
This is the root node. No context has been established yet.
`;
    }

    // -------------------------------------------------------------------------
    // HEAD operations
    // -------------------------------------------------------------------------
    private headPath(branch: string): string {
        return path.join(this.treeDir, DIRS.BRANCHES, branch, 'HEAD');
    }

    async readHEAD(branch: string = DEFAULT_BRANCH): Promise<string> {
        try {
            const content = await fs.promises.readFile(this.headPath(branch), 'utf-8');
            return content.trim() || ROOT_NODE_ID;
        } catch {
            return ROOT_NODE_ID;
        }
    }

    async writeHEAD(branch: string, nodeId: string): Promise<void> {
        const filePath = this.headPath(branch);
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await this.atomicWrite(filePath, nodeId);
    }

    // -------------------------------------------------------------------------
    // Node operations (metadata)
    // -------------------------------------------------------------------------
    private nodePath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.NODES, `${nodeId}.json`);
    }

    async nodeExists(nodeId: string): Promise<boolean> {
        try {
            await fs.promises.access(this.nodePath(nodeId));
            return true;
        } catch {
            return false;
        }
    }

    async readNode(nodeId: string): Promise<NodeMetadata | null> {
        try {
            const content = await fs.promises.readFile(this.nodePath(nodeId), 'utf-8');
            return JSON.parse(content) as NodeMetadata;
        } catch {
            return null;
        }
    }

    async writeNode(nodeId: string, node: NodeMetadata): Promise<void> {
        await this.atomicWrite(this.nodePath(nodeId), JSON.stringify(node, null, 2));
    }

    // -------------------------------------------------------------------------
    // State operations
    // -------------------------------------------------------------------------
    private statePath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.STATES, `${nodeId}.json`);
    }

    async readState(nodeId: string): Promise<PromptState | null> {
        try {
            const content = await fs.promises.readFile(this.statePath(nodeId), 'utf-8');
            return JSON.parse(content) as PromptState;
        } catch {
            return null;
        }
    }

    async writeState(nodeId: string, state: PromptState): Promise<void> {
        await this.atomicWrite(this.statePath(nodeId), JSON.stringify(state, null, 2));
    }

    // -------------------------------------------------------------------------
    // Preamble operations
    // -------------------------------------------------------------------------
    private preamblePath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.PREAMBLES, `${nodeId}.md`);
    }

    async readPreamble(nodeId: string): Promise<string | null> {
        try {
            return await fs.promises.readFile(this.preamblePath(nodeId), 'utf-8');
        } catch {
            return null;
        }
    }

    async writePreamble(nodeId: string, content: string): Promise<void> {
        await this.atomicWrite(this.preamblePath(nodeId), content);
    }

    // -------------------------------------------------------------------------
    // Snapshot operations
    // -------------------------------------------------------------------------
    private snapshotPath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.SNAPSHOTS, `${nodeId}.json`);
    }

    async writeSnapshot(nodeId: string, snapshot: ModelSnapshot): Promise<void> {
        await this.atomicWrite(this.snapshotPath(nodeId), JSON.stringify(snapshot, null, 2));
    }

    async readSnapshot(nodeId: string): Promise<ModelSnapshot | null> {
        try {
            const content = await fs.promises.readFile(this.snapshotPath(nodeId), 'utf-8');
            return JSON.parse(content) as ModelSnapshot;
        } catch {
            return null;
        }
    }

    // -------------------------------------------------------------------------
    // Lock operations (file-based lock)
    // -------------------------------------------------------------------------
    private lockPath(name: string): string {
        return path.join(this.treeDir, DIRS.LOCKS, `${name}.lock`);
    }

    /**
     * Acquire a file lock. Returns a release function.
     * Throws if lock cannot be acquired within timeout.
     */
    async acquireLock(name: string): Promise<() => Promise<void>> {
        const lockFile = this.lockPath(name);
        const startTime = Date.now();
        const lockContent = JSON.stringify({
            pid: process.pid,
            acquired_at: new Date().toISOString(),
        });

        while (Date.now() - startTime < LOCK_TIMEOUT_MS) {
            try {
                // Try to create lock file exclusively
                await fs.promises.writeFile(lockFile, lockContent, { flag: 'wx' });

                // Lock acquired
                return async () => {
                    try {
                        await fs.promises.unlink(lockFile);
                    } catch {
                        // Ignore if already deleted
                    }
                };
            } catch (err: any) {
                if (err.code === 'EEXIST') {
                    // Lock exists, check if stale
                    try {
                        const stat = await fs.promises.stat(lockFile);
                        const age = Date.now() - stat.mtimeMs;
                        if (age > LOCK_TIMEOUT_MS * 2) {
                            // Stale lock, remove it
                            await fs.promises.unlink(lockFile);
                            continue;
                        }
                    } catch {
                        // Lock file gone, retry
                        continue;
                    }

                    // Wait and retry
                    await this.sleep(LOCK_RETRY_MS);
                } else {
                    throw err;
                }
            }
        }

        throw new Error(`Lock acquisition timeout for ${name}`);
    }

    // -------------------------------------------------------------------------
    // Audit log
    // -------------------------------------------------------------------------
    async appendAuditLog(entry: Record<string, unknown>): Promise<void> {
        const logPath = path.join(this.treeDir, DIRS.LOGS, 'audit.jsonl');
        const line = JSON.stringify({
            ...entry,
            ts: new Date().toISOString(),
        }) + '\n';
        await fs.promises.appendFile(logPath, line);
    }

    // -------------------------------------------------------------------------
    // Utilities
    // -------------------------------------------------------------------------
    generateNodeId(): string {
        return `NODE_${ulid()}`;
    }

    private async atomicWrite(filePath: string, content: string): Promise<void> {
        const dir = path.dirname(filePath);
        await fs.promises.mkdir(dir, { recursive: true });

        const tempPath = `${filePath}.${ulid()}.tmp`;
        await fs.promises.writeFile(tempPath, content, 'utf-8');
        await fs.promises.rename(tempPath, filePath);
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // -------------------------------------------------------------------------
    // Branch info (for future multi-branch support)
    // -------------------------------------------------------------------------
    async branchExists(branch: string): Promise<boolean> {
        try {
            await fs.promises.access(this.headPath(branch));
            return true;
        } catch {
            return false;
        }
    }

    // -------------------------------------------------------------------------
    // Bulk read operations (for WebSocket sync)
    // -------------------------------------------------------------------------

    /**
     * Get all nodes with snapshot data, sorted by created_at
     */
    async getAllNodes(): Promise<(NodeMetadata & { snapshot?: any; state_v3?: any })[]> {
        const nodesDir = path.join(this.treeDir, DIRS.NODES);
        try {
            const files = await fs.promises.readdir(nodesDir);
            const nodes: (NodeMetadata & { snapshot?: any; state_v3?: any })[] = [];

            for (const file of files) {
                if (!file.endsWith('.json')) continue;
                const nodeId = file.replace('.json', '');
                const node = await this.readNode(nodeId);
                if (node) {
                    // Get full snapshot for context display
                    const snapshot = await this.readSnapshot(nodeId);
                    // Get v3 state for truths, constraints, pointers
                    const stateV3 = await this.readStateV3(nodeId);
                    nodes.push({
                        ...node,
                        snapshot: snapshot || (nodeId === 'NODE_root' ? { title: 'Root', summary: 'Initial root node' } : undefined),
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
                }
            }

            // Sort by created_at ASC for deterministic order
            return nodes.sort((a, b) =>
                new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
        } catch {
            return [];
        }
    }

    /**
     * Get all branches
     */
    async getAllBranches(): Promise<{ name: string; head: string }[]> {
        const branchesDir = path.join(this.treeDir, DIRS.BRANCHES);
        try {
            const entries = await fs.promises.readdir(branchesDir, { withFileTypes: true });
            const branches: { name: string; head: string }[] = [];

            for (const entry of entries) {
                if (entry.isDirectory()) {
                    const head = await this.readHEAD(entry.name);
                    branches.push({ name: entry.name, head });
                }
            }

            return branches;
        } catch {
            return [{ name: DEFAULT_BRANCH, head: ROOT_NODE_ID }];
        }
    }

    /**
     * Get node with snapshot for tree display
     */
    async getNodeWithSnapshot(nodeId: string): Promise<{
        node: NodeMetadata;
        title?: string;
        summary?: string;
    } | null> {
        const node = await this.readNode(nodeId);
        if (!node) return null;

        const snapshot = await this.readSnapshot(nodeId);
        return {
            node,
            title: snapshot?.title,
            summary: snapshot?.summary,
        };
    }

    // =========================================================================
    // V2: Branch Refs Storage
    // =========================================================================
    private branchStorePath(): string {
        return path.join(this.treeDir, DIRS.REFS, 'branches.json');
    }

    /**
     * Read branch store (all branches + current branch)
     */
    async readBranchStore(): Promise<BranchStore> {
        try {
            const content = await fs.promises.readFile(this.branchStorePath(), 'utf-8');
            return JSON.parse(content) as BranchStore;
        } catch {
            // Default store with main branch
            return {
                branches: [{
                    name: DEFAULT_BRANCH,
                    head_node_id: ROOT_NODE_ID,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                }],
                current_branch: DEFAULT_BRANCH,
                detached_head: null,
            };
        }
    }

    /**
     * Write branch store atomically
     */
    async writeBranchStore(store: BranchStore): Promise<void> {
        await fs.promises.mkdir(path.join(this.treeDir, DIRS.REFS), { recursive: true });
        await this.atomicWrite(this.branchStorePath(), JSON.stringify(store, null, 2));
    }

    /**
     * Get current branch name
     */
    async getCurrentBranch(): Promise<string> {
        const store = await this.readBranchStore();
        return store.current_branch;
    }

    /**
     * Set current branch
     */
    async setCurrentBranch(branchName: string): Promise<void> {
        const store = await this.readBranchStore();
        store.current_branch = branchName;
        store.detached_head = null; // Clear detached state
        await this.writeBranchStore(store);
    }

    /**
     * Set detached HEAD (for checkout without branch)
     */
    async setDetachedHead(nodeId: string): Promise<void> {
        const store = await this.readBranchStore();
        store.detached_head = nodeId;
        await this.writeBranchStore(store);
    }

    /**
     * Get current HEAD (respects detached state)
     */
    async getCurrentHead(): Promise<string> {
        const store = await this.readBranchStore();
        if (store.detached_head) {
            return store.detached_head;
        }
        const branch = store.branches.find(b => b.name === store.current_branch);
        return branch?.head_node_id || ROOT_NODE_ID;
    }

    /**
     * Check if currently in detached HEAD state
     */
    async isDetached(): Promise<boolean> {
        const store = await this.readBranchStore();
        return store.detached_head !== null && store.detached_head !== undefined;
    }

    /**
     * Create a new branch pointing to a node
     */
    async createBranch(name: string, headNodeId: string): Promise<BranchRef> {
        const store = await this.readBranchStore();

        // Check if branch already exists
        if (store.branches.some(b => b.name === name)) {
            throw new Error(`Branch '${name}' already exists`);
        }

        const now = new Date().toISOString();
        const newBranch: BranchRef = {
            name,
            head_node_id: headNodeId,
            created_at: now,
            updated_at: now,
        };

        store.branches.push(newBranch);
        await this.writeBranchStore(store);

        return newBranch;
    }

    /**
     * Update branch HEAD
     */
    async updateBranchHead(branchName: string, nodeId: string): Promise<void> {
        const store = await this.readBranchStore();
        const branch = store.branches.find(b => b.name === branchName);

        if (!branch) {
            throw new Error(`Branch '${branchName}' not found`);
        }

        branch.head_node_id = nodeId;
        branch.updated_at = new Date().toISOString();
        await this.writeBranchStore(store);
    }

    /**
     * Get branch by name
     */
    async getBranch(name: string): Promise<BranchRef | null> {
        const store = await this.readBranchStore();
        return store.branches.find(b => b.name === name) || null;
    }

    /**
     * Get all branch refs
     */
    async getAllBranchRefs(): Promise<BranchRef[]> {
        const store = await this.readBranchStore();
        return store.branches;
    }

    // =========================================================================
    // V2: Node Children (for auto-branching)
    // =========================================================================

    /**
     * Get all children of a node
     */
    async getChildrenOf(parentNodeId: string): Promise<NodeMetadata[]> {
        const allNodes = await this.getAllNodes();
        return allNodes.filter(n => n.parent_node_id === parentNodeId);
    }

    // =========================================================================
    // V2: Event Log (for checkout/branch audit)
    // =========================================================================
    private eventsLogPath(): string {
        return path.join(this.treeDir, DIRS.LOGS, 'events.jsonl');
    }

    /**
     * Append event to events log
     */
    async appendEventLog(entry: EventLogEntry): Promise<void> {
        const line = JSON.stringify(entry) + '\n';
        await fs.promises.appendFile(this.eventsLogPath(), line);
    }

    // =========================================================================
    // V2: UI Debug State (assumptions, confidence)
    // =========================================================================
    private uiDebugPath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.UI_DEBUG, `${nodeId}.json`);
    }

    /**
     * Read UI debug state for a node
     */
    async readUIDebugState(nodeId: string): Promise<UIDebugState | null> {
        try {
            const content = await fs.promises.readFile(this.uiDebugPath(nodeId), 'utf-8');
            return JSON.parse(content) as UIDebugState;
        } catch {
            return null;
        }
    }

    /**
     * Write UI debug state for a node
     */
    async writeUIDebugState(nodeId: string, state: UIDebugState): Promise<void> {
        await fs.promises.mkdir(path.join(this.treeDir, DIRS.UI_DEBUG), { recursive: true });
        await this.atomicWrite(this.uiDebugPath(nodeId), JSON.stringify(state, null, 2));
    }

    // =========================================================================
    // V2: Runtime State V2 (truths, constraints, blockers, etc.)
    // =========================================================================
    private stateV2Path(nodeId: string): string {
        return path.join(this.treeDir, DIRS.STATES, `${nodeId}.v2.json`);
    }

    /**
     * Read V2 runtime state
     */
    async readStateV2(nodeId: string): Promise<RuntimeStateV2 | null> {
        try {
            const content = await fs.promises.readFile(this.stateV2Path(nodeId), 'utf-8');
            return JSON.parse(content) as RuntimeStateV2;
        } catch {
            return null;
        }
    }

    /**
     * Write V2 runtime state
     */
    async writeStateV2(nodeId: string, state: RuntimeStateV2): Promise<void> {
        await this.atomicWrite(this.stateV2Path(nodeId), JSON.stringify(state, null, 2));
    }

    // =========================================================================
    // V3: Runtime State V3 (Record-keyed)
    // =========================================================================
    private stateV3Path(nodeId: string): string {
        return path.join(this.treeDir, DIRS.STATES, `${nodeId}.v3.json`);
    }

    /**
     * Read V3 runtime state (Record-keyed)
     */
    async readStateV3(nodeId: string): Promise<RuntimeStateV3 | null> {
        try {
            const content = await fs.promises.readFile(this.stateV3Path(nodeId), 'utf-8');
            return JSON.parse(content) as RuntimeStateV3;
        } catch {
            return null;
        }
    }

    /**
     * Write V3 runtime state (Record-keyed)
     */
    async writeStateV3(nodeId: string, state: RuntimeStateV3): Promise<void> {
        await this.atomicWrite(this.stateV3Path(nodeId), JSON.stringify(state, null, 2));
    }

    // =========================================================================
    // V3: Node Change Summary (Diffs)
    // =========================================================================
    private diffPath(nodeId: string): string {
        return path.join(this.treeDir, DIRS.DIFFS, `${nodeId}.json`);
    }

    /**
     * Read node change summary (Added/Changed)
     */
    async readDiff(nodeId: string): Promise<NodeChangeSummary | null> {
        try {
            const content = await fs.promises.readFile(this.diffPath(nodeId), 'utf-8');
            return JSON.parse(content) as NodeChangeSummary;
        } catch {
            return null;
        }
    }

    /**
     * Write node change summary
     */
    async writeDiff(nodeId: string, diff: NodeChangeSummary): Promise<void> {
        await this.atomicWrite(this.diffPath(nodeId), JSON.stringify(diff, null, 2));
    }

    // =========================================================================
    // V3: Preamble V3 (Record-keyed, compact)
    // =========================================================================
    private preambleV3Path(nodeId: string): string {
        return path.join(this.treeDir, DIRS.PREAMBLES, `${nodeId}.v3.json`);
    }

    /**
     * Read V3 preamble (Record-keyed, compact)
     */
    async readPreambleV3(nodeId: string): Promise<PreambleV3 | null> {
        try {
            const content = await fs.promises.readFile(this.preambleV3Path(nodeId), 'utf-8');
            return JSON.parse(content) as PreambleV3;
        } catch {
            return null;
        }
    }

    /**
     * Write V3 preamble
     */
    async writePreambleV3(nodeId: string, preamble: PreambleV3): Promise<void> {
        await this.atomicWrite(this.preambleV3Path(nodeId), JSON.stringify(preamble, null, 2));
    }

    // =========================================================================
    // V3: Commit Journal (append-only, crash recovery)
    // =========================================================================
    private journalPath(): string {
        return path.join(this.treeDir, DIRS.JOURNAL, 'commits.jsonl');
    }

    /**
     * Append commit entry to journal (crash recovery)
     */
    async appendCommitJournal(entry: {
        node_id: string;
        parent_id: string | null;
        branch: string;
        title: string;
        ts: string;
    }): Promise<void> {
        const line = JSON.stringify(entry) + '\n';
        await fs.promises.appendFile(this.journalPath(), line);
    }
}

