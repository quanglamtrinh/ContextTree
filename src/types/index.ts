// Types matching Rust backend entities

export interface CommitNode {
    id: string;
    message: string;
    created_at: number;
    prompt_hash?: string;
    model?: string;
    branch_context?: string;
    // Tree structure fields (from MCP server)
    parent_id?: string | null;
    branch?: string;
    snapshot?: ModelSnapshot;
    // Context management fields
    context_summary?: string;
    is_checkpoint: boolean;
    tags: string[];
    token_count: number;
    // Progressive Context MVP v2 fields
    parent_context_pack?: ContextPack;
    agent_context_pack?: ContextPack;
    intake_fields?: IntakeFields;
    checkpoint_id?: string;
    summary_text?: string;
}

// Model snapshot from MCP server (what the model believes)
export interface ModelSnapshot {
    node_id?: string;
    title?: string;
    summary?: string;
    beliefs?: string[];
    assumptions?: string[];
    uncertainties?: string[];
    confidence?: number;
    next_actions?: string[];
    created_at?: string;
    // V3 state data (truths, constraints, pointers, etc.)
    state_v3?: {
        intent: string | null;
        truths: Record<string, { key: string; value: string; domain?: string; source: string }>;
        constraints: Record<string, { key: string; value: string; type: string; source: string }>;
        blockers: Record<string, any>;
        investigations: Record<string, any>;
        implementation_map: Record<string, any>;
        pointers: Record<string, { type: string; path: string; context?: string; created_at: string }>;
    };
}

// Context pack with decisions, facts, and tags (MVP v2)
export interface ContextPack {
    decisions: string[];
    facts: string[];
    tags: string[];
}

// Parsed intake fields from user message
export interface IntakeFields {
    user_goal?: string;
    requirements: string[];
    constraints: string[];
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
