import { create } from 'zustand';
import type { CommitNode, MessageNode, Ref, PromptPack, ModuleSuggestion } from '@/types';

// Check if running in Tauri (Tauri 2.x uses __TAURI_INTERNALS__)
const isTauri = () => {
    return typeof window !== 'undefined' &&
        ('__TAURI__' in window || '__TAURI_INTERNALS__' in window);
};

// Safe invoke wrapper
const safeInvoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    if (!isTauri()) {
        console.warn(`[Mock] invoke('${command}') - not in Tauri environment`);
        throw new Error('Not running in Tauri environment');
    }
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, args);
};

interface AppState {
    // Project state
    projectRoot: string;
    isInitialized: boolean;

    // Git state
    currentBranch: string;
    headCommit: string;
    branches: Ref[];
    commits: CommitNode[];

    // Chat state
    messages: MessageNode[];
    inputMessage: string;

    // Context state
    promptPack: PromptPack | null;
    suggestions: ModuleSuggestion[];

    // UI state
    selectedCommit: string | null;
    isLoading: boolean;
    error: string | null;

    // Multi-project
    availableProjects: Array<{ name: string; path: string; hasTree: boolean }>;

    // Actions
    setProjectRoot: (root: string) => void;
    initProject: () => Promise<void>;
    loadStatus: () => Promise<void>;
    loadCommits: () => Promise<void>;
    loadBranches: () => Promise<void>;
    loadPromptPack: () => Promise<void>;
    createCommit: (message: string, userMsg: string, assistantMsg?: string) => Promise<void>;
    createBranch: (name: string) => Promise<void>;
    createBranchFromNode: (nodeId: string, branchName: string) => Promise<void>;
    deleteNode: (nodeId: string) => Promise<void>;
    checkout: (target: string) => Promise<void>;
    setInputMessage: (msg: string) => void;
    setSelectedCommit: (id: string | null) => void;
    detectModules: (text: string) => Promise<void>;
    // Real-time sync actions
    addNodeFromEvent: (nodeId: string, parentId: string | null, message: string, branch: string) => void;
    addCommittedNode: (nodeId: string, parentId: string, title: string, branch: string, rev: number, snapshot?: any) => void;
    loadTreeFromSync: (nodes: Array<{
        node_id: string;
        parent_node_id: string | null;
        branch: string;
        rev: number;
        created_at: string;
    }>, branches: Array<{ name: string; head: string }>, head: string) => void;
    // Multi-project actions
    setAvailableProjects: (projects: Array<{ name: string; path: string; hasTree: boolean }>) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
    // Initial state
    projectRoot: 'D:\\ContextTree',
    isInitialized: false,
    currentBranch: 'main',
    headCommit: '',
    branches: [],
    commits: [],
    messages: [],
    inputMessage: '',
    promptPack: null,
    suggestions: [],
    selectedCommit: null,
    isLoading: false,
    error: null,
    availableProjects: [],

    // Actions
    setProjectRoot: (root) => set({ projectRoot: root }),

    initProject: async () => {
        set({ isLoading: true, error: null });

        // WS-only mode: state is loaded via tree_sync events.
        // Keep this action for compatibility but do not require manual init.
        set({
            isLoading: false,
            error: null,
        });
    },

    loadStatus: async () => {
        const { projectRoot } = get();
        try {
            const status = await safeInvoke<{ currentBranch: string; headCommit: string }>('ctx_status', { projectRoot });
            set({
                currentBranch: status.currentBranch,
                headCommit: status.headCommit,
                isInitialized: true,
                error: null,
            });
        } catch (e) {
            // Don't show error for uninitialized project - this is expected
            const errorMsg = String(e);
            if (errorMsg.includes('unable to open database') || errorMsg.includes('Not running in Tauri')) {
                set({ isInitialized: false, error: null });
            } else {
                set({ error: errorMsg });
            }
        }
    },

    loadCommits: async () => {
        const { projectRoot } = get();
        try {
            const commits = await safeInvoke<CommitNode[]>('ctx_log', { projectRoot, limit: 100 });
            set({ commits });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    loadBranches: async () => {
        const { projectRoot } = get();
        try {
            const branches = await safeInvoke<Ref[]>('ctx_branch_list', { projectRoot });
            set({ branches });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    loadPromptPack: async () => {
        const { projectRoot } = get();
        try {
            const pack = await safeInvoke<PromptPack>('ctx_pack', { projectRoot });
            set({ promptPack: pack });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    createCommit: async (message, userMsg, assistantMsg) => {
        const { projectRoot } = get();
        set({ isLoading: true });
        try {
            await safeInvoke('ctx_commit', {
                projectRoot,
                message,
                userMessage: userMsg,
                assistantMessage: assistantMsg
            });
            await get().loadStatus();
            await get().loadCommits();
        } catch (e) {
            set({ error: String(e) });
        } finally {
            set({ isLoading: false });
        }
    },

    createBranch: async (name) => {
        const { projectRoot } = get();
        try {
            await safeInvoke('ctx_branch_create', { projectRoot, branchName: name });
            await get().loadBranches();
        } catch (e) {
            set({ error: String(e) });
        }
    },

    createBranchFromNode: async (nodeId, branchName) => {
        const { projectRoot, commits, branches } = get();
        set({ isLoading: true });

        try {
            if (isTauri()) {
                // Production: call Tauri backend
                await safeInvoke('ctx_branch_from_node', {
                    projectRoot,
                    nodeId,
                    branchName
                });
                await get().loadBranches();
                await get().loadCommits();
            } else {
                // Demo mode: create mock branch node
                const parentNode = commits.find(c => c.id === nodeId);
                if (!parentNode) {
                    throw new Error('Node not found');
                }

                // Create new branch commit
                const newNodeId = `branch-${Date.now()}`;
                const newCommit = {
                    id: newNodeId,
                    message: `Branch: ${branchName}`,
                    created_at: Date.now(),
                    prompt_hash: undefined,
                    model: undefined,
                    branch_context: undefined,
                    context_summary: undefined,
                    is_checkpoint: false,
                    tags: [] as string[],
                    token_count: 0,
                    parent_id: nodeId,
                    branch: branchName,
                };

                // Create new branch ref
                const newBranch = {
                    name: branchName,
                    ref_type: 'branch' as const,
                    commit_id: newNodeId,
                };

                set({
                    commits: [...commits, newCommit] as CommitNode[],
                    branches: [...branches, newBranch],
                });
            }
        } catch (e) {
            set({ error: String(e) });
            throw e;
        } finally {
            set({ isLoading: false });
        }
    },

    deleteNode: async (nodeId) => {
        const { commits, branches, selectedCommit } = get();
        set({ isLoading: true });

        try {
            // Find all nodes to delete (this node + all descendants)
            const nodesToDelete = new Set<string>([nodeId]);
            let changed = true;
            while (changed) {
                changed = false;
                for (const commit of commits) {
                    const parentId = (commit as any).parent_id;
                    if (parentId && nodesToDelete.has(parentId) && !nodesToDelete.has(commit.id)) {
                        nodesToDelete.add(commit.id);
                        changed = true;
                    }
                }
            }

            // Filter out deleted nodes
            const newCommits = commits.filter(c => !nodesToDelete.has(c.id));

            // Filter out branches that point to deleted nodes
            const newBranches = branches.filter(b => !nodesToDelete.has(b.commit_id));

            // Clear selection if deleted
            const newSelectedCommit = selectedCommit && nodesToDelete.has(selectedCommit) ? null : selectedCommit;

            set({
                commits: newCommits,
                branches: newBranches,
                selectedCommit: newSelectedCommit,
            });
        } catch (e) {
            set({ error: String(e) });
            throw e;
        } finally {
            set({ isLoading: false });
        }
    },

    checkout: async (target) => {
        const { projectRoot } = get();
        set({ isLoading: true });
        try {
            await safeInvoke('ctx_checkout', { projectRoot, target });
            await get().loadStatus();
            await get().loadCommits();
        } catch (e) {
            set({ error: String(e) });
        } finally {
            set({ isLoading: false });
        }
    },

    setInputMessage: (msg) => set({ inputMessage: msg }),

    setSelectedCommit: (id) => set({ selectedCommit: id }),

    detectModules: async (text) => {
        try {
            const suggestions = await safeInvoke<ModuleSuggestion[]>('ctx_suggest_modules', { text });
            set({ suggestions });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    // Real-time sync: add node from WebSocket event
    addNodeFromEvent: (nodeId, parentId, message, branch) => {
        const { commits, isInitialized } = get();

        // Wait for app to be initialized with demo/real data first
        if (!isInitialized || commits.length === 0) {
            console.log('[addNodeFromEvent] App not ready yet, skipping. isInitialized:', isInitialized, 'commits:', commits.length);
            return;
        }

        console.log('[addNodeFromEvent] Current commits count:', commits.length);
        console.log('[addNodeFromEvent] Adding node:', { nodeId, parentId, message, branch });

        // Check if node already exists
        if (commits.some(c => c.id === nodeId)) {
            console.log('[addNodeFromEvent] Node already exists:', nodeId);
            return;
        }

        // Check if parent exists
        const parentExists = commits.some(c => c.id === parentId);
        if (!parentExists) {
            console.log('[addNodeFromEvent] Parent not found:', parentId);
            return;
        }

        // Create new commit node with all required fields
        const newCommit = {
            id: nodeId,
            message,
            created_at: Date.now(),
            parent_id: parentId,
            branch,
            // Add missing optional fields to match CommitNode type
            prompt_hash: undefined,
            model: undefined,
            branch_context: undefined,
            context_summary: undefined,
            is_checkpoint: false,
            tags: [] as string[],
            token_count: 0,
        };

        // Update commits - create new array
        const newCommits = [...commits, newCommit];
        console.log('[addNodeFromEvent] New commits count:', newCommits.length);

        set({
            commits: newCommits as any,
            headCommit: nodeId,
        });

        console.log('[addNodeFromEvent] State updated. Node added:', nodeId.slice(0, 8));
    },

    // Real-time sync: add node from State Folding commit event
    addCommittedNode: (nodeId, parentId, title, branch, rev, snapshot) => {
        const { commits, isInitialized, branches } = get();

        // Wait for app to be initialized
        if (!isInitialized) {
            console.log('[addCommittedNode] App not ready yet, skipping');
            return;
        }

        console.log('[addCommittedNode] Adding committed node:', { nodeId, parentId, title, branch, rev });

        // Check if node already exists
        if (commits.some(c => c.id === nodeId)) {
            console.log('[addCommittedNode] Node already exists:', nodeId);
            return;
        }

        // For State Folding, parent might be NODE_root which may not be in demo commits
        // Accept the node anyway if parent is not found (it's in .tree/ storage)
        const parentExists = parentId === 'NODE_root' || commits.some(c => c.id === parentId);
        if (!parentExists) {
            console.log('[addCommittedNode] Parent not in UI state, adding node anyway:', parentId);
        }

        // Create new commit node with snapshot for ContextLens display
        const newCommit = {
            id: nodeId,
            message: title,
            created_at: Date.now(),
            parent_id: parentId,
            branch,
            snapshot, // Include snapshot for real-time context display
            prompt_hash: undefined,
            model: undefined,
            branch_context: undefined,
            context_summary: undefined,
            is_checkpoint: false,
            tags: [] as string[],
            token_count: 0,
        };

        // Update commits
        const newCommits = [...commits, newCommit];

        // Update branch ref if this is the main branch
        const newBranches = branches.map(b =>
            b.name === branch ? { ...b, commit_id: nodeId } : b
        );

        set({
            commits: newCommits as any,
            headCommit: nodeId,
            branches: newBranches,
        });

        console.log('[addCommittedNode] State updated. Node added:', nodeId.slice(0, 12), 'rev:', rev);
    },

    // Load full tree from WebSocket sync event
    loadTreeFromSync: (nodes, branches, head) => {
        console.log('[loadTreeFromSync] Loading tree:', nodes.length, 'nodes');

        // Convert nodes to CommitNode format - include full snapshot + state_v3
        const commits = nodes.map((node: any) => ({
            id: node.node_id,
            message: node.snapshot?.title || (node.node_id === 'NODE_root' ? 'Root' : node.node_id.slice(5, 17)),
            created_at: new Date(node.created_at).getTime(),
            parent_id: node.parent_node_id,
            branch: node.branch,
            snapshot: { ...node.snapshot, state_v3: node.state_v3 }, // Snapshot + V3 state for ContextLens
            prompt_hash: undefined,
            model: undefined,
            branch_context: undefined,
            context_summary: undefined,
            is_checkpoint: false,
            tags: [] as string[],
            token_count: 0,
        }));

        // Convert branches to Ref format
        const branchRefs = branches.map(b => ({
            name: b.name,
            ref_type: 'branch' as const,
            commit_id: b.head,
        }));

        set({
            isInitialized: true,
            commits: commits as any,
            headCommit: head,
            branches: branchRefs,
            isLoading: false,
            error: null,
        });

        console.log('[loadTreeFromSync] Tree loaded. HEAD:', head);
    },

    // Multi-project
    setAvailableProjects: (projects) => set({ availableProjects: projects }),
}));
