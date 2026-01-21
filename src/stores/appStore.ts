import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { CommitNode, MessageNode, Ref, PromptPack, ModuleSuggestion } from '@/types';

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

    // Actions
    setProjectRoot: (root: string) => void;
    initProject: () => Promise<void>;
    loadStatus: () => Promise<void>;
    loadCommits: () => Promise<void>;
    loadBranches: () => Promise<void>;
    loadPromptPack: () => Promise<void>;
    createCommit: (message: string, userMsg: string, assistantMsg?: string) => Promise<void>;
    createBranch: (name: string) => Promise<void>;
    checkout: (target: string) => Promise<void>;
    setInputMessage: (msg: string) => void;
    setSelectedCommit: (id: string | null) => void;
    detectModules: (text: string) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
    // Initial state
    projectRoot: '',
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

    // Actions
    setProjectRoot: (root) => set({ projectRoot: root }),

    initProject: async () => {
        const { projectRoot } = get();
        set({ isLoading: true, error: null });
        try {
            await invoke('ctx_init', { projectRoot });
            set({ isInitialized: true });
            await get().loadStatus();
            await get().loadCommits();
            await get().loadBranches();
        } catch (e) {
            set({ error: String(e) });
        } finally {
            set({ isLoading: false });
        }
    },

    loadStatus: async () => {
        const { projectRoot } = get();
        try {
            const status = await invoke<{ currentBranch: string; headCommit: string }>('ctx_status', { projectRoot });
            set({
                currentBranch: status.currentBranch,
                headCommit: status.headCommit,
                isInitialized: true
            });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    loadCommits: async () => {
        const { projectRoot } = get();
        try {
            const commits = await invoke<CommitNode[]>('ctx_log', { projectRoot, limit: 100 });
            set({ commits });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    loadBranches: async () => {
        const { projectRoot } = get();
        try {
            const branches = await invoke<Ref[]>('ctx_branch_list', { projectRoot });
            set({ branches });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    loadPromptPack: async () => {
        const { projectRoot } = get();
        try {
            const pack = await invoke<PromptPack>('ctx_pack', { projectRoot });
            set({ promptPack: pack });
        } catch (e) {
            set({ error: String(e) });
        }
    },

    createCommit: async (message, userMsg, assistantMsg) => {
        const { projectRoot } = get();
        set({ isLoading: true });
        try {
            await invoke('ctx_commit', {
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
            await invoke('ctx_branch_create', { projectRoot, branchName: name });
            await get().loadBranches();
        } catch (e) {
            set({ error: String(e) });
        }
    },

    checkout: async (target) => {
        const { projectRoot } = get();
        set({ isLoading: true });
        try {
            await invoke('ctx_checkout', { projectRoot, target });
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
            const suggestions = await invoke<ModuleSuggestion[]>('ctx_suggest_modules', { text });
            set({ suggestions });
        } catch (e) {
            set({ error: String(e) });
        }
    },
}));
