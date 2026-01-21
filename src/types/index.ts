// Types matching Rust backend entities

export interface CommitNode {
    id: string;
    message: string;
    created_at: number;
    prompt_hash?: string;
    model?: string;
    branch_context?: string;
}

export interface MessageNode {
    id: string;
    commit_id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    created_at: number;
}

export interface Module {
    id: string;
    name: string;
    module_type: 'fact' | 'decision' | 'spec' | 'constraint' | 'note';
    scope: 'global' | 'branch';
    created_at: number;
}

export interface Ref {
    name: string;
    ref_type: 'branch' | 'tag' | 'head';
    commit_id: string;
}

export interface PromptPack {
    system_prompt: string;
    modules: ModuleContent[];
    messages: MessageContent[];
    token_estimate: number;
    metadata: PackMetadata;
}

export interface ModuleContent {
    name: string;
    module_type: string;
    content: string;
}

export interface MessageContent {
    role: string;
    content: string;
}

export interface PackMetadata {
    head_commit: string;
    branch: string;
    commit_count: number;
    stopped_at_summary?: string;
}

export interface ModuleSuggestion {
    name: string;
    module_type: string;
    content: string;
    confidence: number;
}

// DAG visualization types
export interface DAGNode {
    id: string;
    type: 'commit' | 'summary';
    data: {
        commit: CommitNode;
        isCurrent: boolean;
        branches: string[];
    };
    position: { x: number; y: number };
}

export interface DAGEdge {
    id: string;
    source: string;
    target: string;
    animated?: boolean;
}
