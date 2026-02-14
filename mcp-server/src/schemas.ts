/**
 * Tree Brain - State Folding Schemas
 * 
 * Core types:
 * - NodeMetadata: tree structure + versioning
 * - PromptState: source of truth for prompting model
 * - ModelSnapshot: what model believes (for user/debug)
 * - DeltaPacket: input from model to update state
 */

import { z } from 'zod';

// =============================================================================
// Limits (prevent context bloat)
// =============================================================================
export const LIMITS = {
    // String lengths
    TITLE_MAX: 120,
    SUMMARY_MAX: 300,
    GOAL_MAX: 500,
    ITEM_MAX: 200,

    // Array sizes
    CONSTRAINTS_MAX: 10,
    DECISIONS_MAX: 10,
    FACTS_MAX: 15,
    OPEN_QUESTIONS_MAX: 10,
    PREFERENCES_MAX: 8,
    ENTITIES_MAX: 20,
    FILES_MAX: 15,
    BELIEFS_MAX: 10,
    ASSUMPTIONS_MAX: 10,
    UNCERTAINTIES_MAX: 10,
    NEXT_ACTIONS_MAX: 7,

    // Preamble limits
    PREAMBLE_MAX_LINES: 30,
    PREAMBLE_MAX_CHARS: 1500,
} as const;

// =============================================================================
// Helper schemas
// =============================================================================
const TrimmedString = (maxLen?: number) => {
    const base = z.string();
    if (maxLen) {
        return base.max(maxLen).transform(s => s.trim());
    }
    return base.transform(s => s.trim());
};

const StringArrayItem = (maxLen: number) =>
    z.string().max(maxLen).transform(s => s.trim());

const StringArray = (maxItems: number) =>
    z.array(StringArrayItem(LIMITS.ITEM_MAX)).max(maxItems);

// Path sanitization
const SafePath = z.string()
    .refine(p => !p.startsWith('/') && !p.match(/^[A-Za-z]:/), 'Absolute paths not allowed')
    .refine(p => !p.includes('..'), 'Parent directory traversal not allowed')
    .refine(p => !p.includes('\0'), 'Null bytes not allowed')
    .transform(p => p.replace(/\\/g, '/').replace(/^\.\//, ''));

// =============================================================================
// Node Metadata (nodes/<node_id>.json)
// Tree structure + versioning
// =============================================================================
export const NodeMetadataSchema = z.object({
    node_id: z.string(),
    parent_node_id: z.string().nullable(),
    branch: z.string().default('main'),
    rev: z.number().int().min(0),
    created_at: z.string(),
});

export type NodeMetadata = z.infer<typeof NodeMetadataSchema>;

// =============================================================================
// Prompt State (states/<node_id>.json)
// Source of truth for prompting model
// =============================================================================
export const PromptStateSchema = z.object({
    node_id: z.string(),
    goal: z.string().max(LIMITS.GOAL_MAX).nullable(),
    constraints: z.array(z.string()).default([]),
    decisions: z.array(z.string()).default([]),
    facts: z.array(z.string()).default([]),
    open_questions: z.array(z.string()).default([]),
    preferences: z.array(z.string()).default([]),
    entities: z.array(z.string()).default([]),
    files_touched: z.array(z.string()).default([]),
    created_at: z.string(),
    updated_at: z.string(),
});

export type PromptState = z.infer<typeof PromptStateSchema>;

// =============================================================================
// Model Snapshot (snapshots/<node_id>.json)
// What model believes - for user display and debugging
// =============================================================================
export const ModelSnapshotSchema = z.object({
    node_id: z.string(),
    title: z.string(),
    summary: z.string(),
    beliefs: z.array(z.string()).default([]),
    assumptions: z.array(z.string()).default([]),
    uncertainties: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1),
    next_actions: z.array(z.string()).default([]),
    raw_delta: z.record(z.string(), z.unknown()), // preserved for audit
    created_at: z.string(),
});

export type ModelSnapshot = z.infer<typeof ModelSnapshotSchema>;

// =============================================================================
// Delta Packet (input from model via commit_node_update)
// =============================================================================
export const DeltaPacketSchema = z.object({
    // === Snapshot fields (for user) ===
    title: TrimmedString(LIMITS.TITLE_MAX),
    summary: TrimmedString(LIMITS.SUMMARY_MAX),
    beliefs: StringArray(LIMITS.BELIEFS_MAX).optional().default([]),
    assumptions: StringArray(LIMITS.ASSUMPTIONS_MAX).optional().default([]),
    uncertainties: StringArray(LIMITS.UNCERTAINTIES_MAX).optional().default([]),
    confidence: z.number().min(0).max(1).optional().default(0.5),
    next_actions: StringArray(LIMITS.NEXT_ACTIONS_MAX).optional().default([]),

    // === State delta fields (for system) ===
    goal_update: z.string().max(LIMITS.GOAL_MAX).nullable().optional(),

    constraints_add: StringArray(LIMITS.CONSTRAINTS_MAX).optional().default([]),
    constraints_remove: StringArray(LIMITS.CONSTRAINTS_MAX).optional().default([]),

    decisions_add: StringArray(LIMITS.DECISIONS_MAX).optional().default([]),
    decisions_remove: StringArray(LIMITS.DECISIONS_MAX).optional().default([]),

    facts_add: StringArray(LIMITS.FACTS_MAX).optional().default([]),
    facts_remove: StringArray(LIMITS.FACTS_MAX).optional().default([]),

    open_questions_add: StringArray(LIMITS.OPEN_QUESTIONS_MAX).optional().default([]),
    open_questions_remove: StringArray(LIMITS.OPEN_QUESTIONS_MAX).optional().default([]),

    preferences_add: StringArray(LIMITS.PREFERENCES_MAX).optional().default([]),
    preferences_remove: StringArray(LIMITS.PREFERENCES_MAX).optional().default([]),

    entities_add: StringArray(LIMITS.ENTITIES_MAX).optional().default([]),
    entities_remove: StringArray(LIMITS.ENTITIES_MAX).optional().default([]),

    files_touched_add: z.array(SafePath).max(LIMITS.FILES_MAX).optional().default([]),
    files_touched_remove: z.array(SafePath).max(LIMITS.FILES_MAX).optional().default([]),
});

export type DeltaPacket = z.infer<typeof DeltaPacketSchema>;

// =============================================================================
// Tool Request Schemas
// =============================================================================
export const GetPromptPreambleRequestSchema = z.object({
    branch: z.string().optional().default('main'),
    // Absolute path to target project root (optional in single-project mode)
    project_root: z.string().min(1).optional(),
});

export const CommitNodeUpdateRequestSchema = z.object({
    // REQUIRED: Stable ID for this turn - hash(user_message) or cursor_message_id
    turn_id: z.string().min(1, 'turn_id is required'),
    // REQUIRED: head_node_id from READ phase for conflict detection
    expected_parent_id: z.string().min(1, 'expected_parent_id is required'),
    branch: z.string().optional().default('main'),
    // Absolute path to target project root (optional in single-project mode)
    project_root: z.string().min(1).optional(),
    delta_packet: DeltaPacketSchema,
});

// =============================================================================
// Error codes
// =============================================================================
export const ERROR_CODES = {
    // Conflict
    CONFLICT: 'CONFLICT',

    // Request errors
    NODE_NOT_FOUND: 'NODE_NOT_FOUND',
    STATE_NOT_FOUND: 'STATE_NOT_FOUND',
    HEAD_NOT_FOUND: 'HEAD_NOT_FOUND',

    // Validation errors
    INVALID_SCHEMA: 'INVALID_SCHEMA',
    INVALID_DELTA: 'INVALID_DELTA',
    MISSING_FIELD: 'MISSING_FIELD',
    TOO_LONG: 'TOO_LONG',
    INVALID_PATH: 'INVALID_PATH',

    // Idempotency
    DUPLICATE_TURN: 'DUPLICATE_TURN',

    // Infrastructure errors
    HEAD_LOCK_FAILED: 'HEAD_LOCK_FAILED',
    PERSIST_FAILED: 'PERSIST_FAILED',
    INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = typeof ERROR_CODES[keyof typeof ERROR_CODES];

// =============================================================================
// Structured Error Response
// =============================================================================
export interface StructuredError {
    ok: false;
    error: {
        code: ErrorCode;
        message: string;
        retryable: boolean;
        details?: Record<string, unknown>;
        suggestion?: string;
    };
}

export function createError(
    code: ErrorCode,
    message: string,
    retryable: boolean,
    details?: Record<string, unknown>,
    suggestion?: string
): StructuredError {
    return {
        ok: false,
        error: { code, message, retryable, details, suggestion },
    };
}

// =============================================================================
// Success Response types
// =============================================================================
export interface GetPromptPreambleResponse {
    ok: true;
    head_node_id: string;
    prompt_preamble_text: string;
    branch_rev: number;
}

export interface CommitNodeUpdateResponse {
    ok: true;
    node_id: string;
    parent_id: string;
    branch_rev: number;
}

// Skipped response - when no actual commit was made
export interface CommitSkippedResponse {
    ok: true;
    skipped: true;
    reason: 'duplicate_turn' | 'no_changes';
    node_id?: string;  // Existing node_id if duplicate
    turn_id: string;
}

export type ToolResponse = GetPromptPreambleResponse | CommitNodeUpdateResponse | CommitSkippedResponse | StructuredError;

// =============================================================================
// V2 Schema - User-Correctable State
// =============================================================================

// --- Limits V2 ---
export const LIMITS_V2 = {
    ...LIMITS,
    TRUTHS_MAX: 20,
    BLOCKERS_MAX: 10,
    INVESTIGATIONS_MAX: 10,
    IMPLEMENTATION_MAX: 15,
    POINTERS_FILES_MAX: 15,
    POINTERS_NODES_MAX: 10,
    POINTERS_URLS_MAX: 5,
    ASSUMPTIONS_CANDIDATES_MAX: 10,

    // Preamble token budget
    PREAMBLE_TARGET_TOKENS: 800,
    PREAMBLE_WARNING_TOKENS: 1000,
    PREAMBLE_HARD_CAP_TOKENS: 1200,
} as const;

// --- Truth (keyed fact) ---
export const TruthSchema = z.object({
    key: z.string().min(1),
    value: z.string().max(LIMITS.ITEM_MAX),
    domain: z.enum(['architecture', 'user-pref', 'technical', 'business', 'general']).optional().default('general'),
    source: z.enum(['model', 'user']),
    confirmed_at: z.string().optional(),
});
export type Truth = z.infer<typeof TruthSchema>;

// --- Constraint ---
export const ConstraintSchema = z.object({
    key: z.string().min(1),
    value: z.string().max(LIMITS.ITEM_MAX),
    type: z.enum(['technical', 'user', 'performance', 'security']),
    source: z.enum(['model', 'user']),
});
export type Constraint = z.infer<typeof ConstraintSchema>;

// --- Blocker ---
export const BlockerSchema = z.object({
    id: z.string().min(1),
    description: z.string().max(LIMITS.ITEM_MAX),
    status: z.enum(['open', 'resolved']),
    resolution: z.string().max(LIMITS.ITEM_MAX).optional(),
    created_at: z.string(),
    resolved_at: z.string().optional(),
});
export type Blocker = z.infer<typeof BlockerSchema>;

// --- Investigation (non-blocking question) ---
export const InvestigationSchema = z.object({
    id: z.string().min(1),
    question: z.string().max(LIMITS.ITEM_MAX),
    priority: z.enum(['low', 'medium', 'high']),
    status: z.enum(['open', 'closed']),
});
export type Investigation = z.infer<typeof InvestigationSchema>;

// --- Implementation Item ---
export const ImplementationItemSchema = z.object({
    id: z.string().min(1),
    description: z.string().max(LIMITS.ITEM_MAX),
    status: z.enum(['planned', 'in_progress', 'done']),
    file_path: z.string().optional(),
    last_touched_turn: z.string().optional(),
    created_at: z.string(),
    completed_at: z.string().optional(),
});
export type ImplementationItem = z.infer<typeof ImplementationItemSchema>;

// --- Pointers ---
export const PointersSchema = z.object({
    files: z.array(z.string()).max(LIMITS_V2.POINTERS_FILES_MAX).default([]),
    nodes: z.array(z.string()).max(LIMITS_V2.POINTERS_NODES_MAX).default([]),
    urls: z.array(z.string()).max(LIMITS_V2.POINTERS_URLS_MAX).default([]),
});
export type Pointers = z.infer<typeof PointersSchema>;

// --- Runtime State V2 (for preamble) ---
export const RuntimeStateV2Schema = z.object({
    node_id: z.string(),
    schema_version: z.literal(2).default(2),
    intent: z.string().max(LIMITS.GOAL_MAX).nullable(),
    truths: z.array(TruthSchema).max(LIMITS_V2.TRUTHS_MAX).default([]),
    constraints: z.array(ConstraintSchema).max(LIMITS_V2.BLOCKERS_MAX).default([]),
    blockers: z.array(BlockerSchema).max(LIMITS_V2.BLOCKERS_MAX).default([]),
    investigations: z.array(InvestigationSchema).max(LIMITS_V2.INVESTIGATIONS_MAX).default([]),
    implementation_map: z.array(ImplementationItemSchema).max(LIMITS_V2.IMPLEMENTATION_MAX).default([]),
    pointers: PointersSchema.default({ files: [], nodes: [], urls: [] }),
    created_at: z.string(),
    updated_at: z.string(),
});
export type RuntimeStateV2 = z.infer<typeof RuntimeStateV2Schema>;

// --- Assumption (pending user decision) ---
export const AssumptionSchema = z.object({
    id: z.string().min(1),
    statement: z.string().max(LIMITS.ITEM_MAX),
    status: z.enum(['pending', 'confirmed', 'rejected']),
    promote_to: z.enum(['truth', 'constraint']).optional(),
});
export type Assumption = z.infer<typeof AssumptionSchema>;

// --- UI Debug State (not in preamble) ---
export const UIDebugStateSchema = z.object({
    node_id: z.string(),
    assumptions_candidates: z.array(AssumptionSchema).max(LIMITS_V2.ASSUMPTIONS_CANDIDATES_MAX).default([]),
    verbose_notes: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1).default(0.5),
    impact_assessment: z.string().optional(),
});
export type UIDebugState = z.infer<typeof UIDebugStateSchema>;

// --- Node Type ---
export const NodeTypeSchema = z.enum(['model_commit', 'user_correction', 'system_init']);
export type NodeType = z.infer<typeof NodeTypeSchema>;

// --- Node Metadata V2 (NO branch field) ---
export const NodeMetadataV2Schema = z.object({
    node_id: z.string(),
    parent_node_id: z.string().nullable(),
    type: NodeTypeSchema,
    rev: z.number().int().min(0),
    created_at: z.string(),
    created_on_branch: z.string().optional(), // audit only, not canonical
    corrected_fields: z.array(z.string()).optional(), // for user_correction nodes
});
export type NodeMetadataV2 = z.infer<typeof NodeMetadataV2Schema>;

// --- Branch Ref ---
export const BranchRefSchema = z.object({
    name: z.string().min(1),
    head_node_id: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
});
export type BranchRef = z.infer<typeof BranchRefSchema>;

// --- Branch Store ---
export const BranchStoreSchema = z.object({
    branches: z.array(BranchRefSchema),
    current_branch: z.string(),
    detached_head: z.string().nullable().optional(), // for detached HEAD mode
});
export type BranchStore = z.infer<typeof BranchStoreSchema>;

// --- Checkout Mode ---
export const CheckoutModeSchema = z.enum(['detached', 'new_branch', 'move_branch']);
export type CheckoutMode = z.infer<typeof CheckoutModeSchema>;

// =============================================================================
// V2 Tool Request Schemas
// =============================================================================

// --- apply_user_patch ---
export const AssumptionDecisionSchema = z.object({
    id: z.string().min(1),
    decision: z.enum(['true', 'false', 'pass']),
    promote_to: z.enum(['truth', 'constraint']).optional(),
    promoted_value: z.string().max(LIMITS.ITEM_MAX).optional(),
});
export type AssumptionDecision = z.infer<typeof AssumptionDecisionSchema>;

export const BlockerResolutionSchema = z.object({
    id: z.string().min(1),
    resolution: z.string().max(LIMITS.ITEM_MAX),
});
export type BlockerResolution = z.infer<typeof BlockerResolutionSchema>;

export const UserPatchSchema = z.object({
    intent_update: z.string().max(LIMITS.GOAL_MAX).optional(),
    truths_add: z.array(TruthSchema).optional(),
    truths_remove: z.array(z.string()).optional(), // by key
    constraints_add: z.array(ConstraintSchema).optional(),
    constraints_remove: z.array(z.string()).optional(), // by key
    blockers_add: z.array(BlockerSchema).optional(),
    blockers_resolve: z.array(BlockerResolutionSchema).optional(),
    investigations_add: z.array(InvestigationSchema).optional(),
    investigations_close: z.array(z.string()).optional(), // by id
    assumptions_decisions: z.array(AssumptionDecisionSchema).optional(),
    pointers_add: PointersSchema.partial().optional(),
    pointers_remove: PointersSchema.partial().optional(),
});
export type UserPatch = z.infer<typeof UserPatchSchema>;

export const ApplyUserPatchRequestSchema = z.object({
    target_node_id: z.string().min(1),
    // Absolute path to target project root (optional in single-project mode)
    project_root: z.string().min(1).optional(),
    patch: UserPatchSchema,
});
export type ApplyUserPatchRequest = z.infer<typeof ApplyUserPatchRequestSchema>;

// --- checkout_node ---
export const CheckoutNodeRequestSchema = z.object({
    target_node_id: z.string().min(1),
    mode: CheckoutModeSchema,
    branch_name: z.string().optional(),
    // Absolute path to target project root (optional in single-project mode)
    project_root: z.string().min(1).optional(),
});
export type CheckoutNodeRequest = z.infer<typeof CheckoutNodeRequestSchema>;

// --- V2 Response types ---
export interface ApplyUserPatchResponse {
    ok: true;
    node_id: string;
    parent_id: string;
    type: 'user_correction';
    branch: string;
    auto_branched?: boolean;
}

export interface CheckoutNodeResponse {
    ok: true;
    mode: CheckoutMode;
    target_node_id: string;
    branch?: string;
    detached?: boolean;
}

// --- Event Log Entry ---
export const EventLogEntrySchema = z.object({
    type: z.enum(['checkout', 'branch_created', 'branch_deleted', 'head_moved']),
    mode: CheckoutModeSchema.optional(),
    from_node: z.string().optional(),
    to_node: z.string(),
    branch: z.string().optional(),
    ts: z.string(),
});
export type EventLogEntry = z.infer<typeof EventLogEntrySchema>;

// =============================================================================
// V3 Schema - Record-Keyed State + Node Change Summary
// =============================================================================

// --- Pointer Entry ---
export const PointerEntrySchema = z.object({
    type: z.enum(['file', 'node', 'url']),
    path: z.string(),
    context: z.string().max(LIMITS.ITEM_MAX).optional(),
    created_at: z.string(),
});
export type PointerEntry = z.infer<typeof PointerEntrySchema>;

// --- Runtime State V3 (Record-keyed) ---
export const RuntimeStateV3Schema = z.object({
    node_id: z.string(),
    schema_version: z.literal(3).default(3),
    intent: z.string().max(LIMITS.GOAL_MAX).nullable(),

    // Record-keyed maps
    truths: z.record(z.string(), TruthSchema).default({}),
    constraints: z.record(z.string(), ConstraintSchema).default({}),
    blockers: z.record(z.string(), BlockerSchema).default({}),
    investigations: z.record(z.string(), InvestigationSchema).default({}),
    implementation_map: z.record(z.string(), ImplementationItemSchema).default({}),
    pointers: z.record(z.string(), PointerEntrySchema).default({}),

    created_at: z.string(),
    updated_at: z.string(),
});
export type RuntimeStateV3 = z.infer<typeof RuntimeStateV3Schema>;

// --- Change Item (for diff) ---
export const ChangeKindSchema = z.enum([
    'intent',
    'truth',
    'constraint',
    'blocker',
    'investigation',
    'work_item',
    'pointer',
]);
export type ChangeKind = z.infer<typeof ChangeKindSchema>;

export const ChangeTypeSchema = z.enum([
    'added',
    'updated',
    'removed',
    'resolved',
    'status_changed',
]);
export type ChangeType = z.infer<typeof ChangeTypeSchema>;

export const ChangeItemSchema = z.object({
    kind: ChangeKindSchema,
    change_type: ChangeTypeSchema,

    // Keyed items
    key: z.string().optional(),
    id: z.string().optional(),

    // Human-readable diff
    before: z.string().optional(),
    after: z.string().optional(),

    // Optional metadata
    domain: z.string().optional(),
    constraint_type: z.string().optional(),
    status_before: z.string().optional(),
    status_after: z.string().optional(),
    priority_before: z.number().optional(),
    priority_after: z.number().optional(),

    // Pointer info
    pointer_type: z.enum(['file', 'node', 'url']).optional(),
    path: z.string().optional(),
});
export type ChangeItem = z.infer<typeof ChangeItemSchema>;

// --- Node Change Summary (Effective Diff) ---
export const NodeChangeSummarySchema = z.object({
    added: z.array(ChangeItemSchema).default([]),
    changed: z.array(ChangeItemSchema).default([]),
});
export type NodeChangeSummary = z.infer<typeof NodeChangeSummarySchema>;

// --- Preamble V3 (compact, for READ) ---
export const PreambleV3Schema = z.object({
    version: z.literal('3.0').default('3.0'),
    node_id: z.string(),
    parent_id: z.string().nullable(),
    active_branch: z.string(),

    // Core state (Record-keyed)
    intent: z.string().nullable(),
    truths: z.record(z.string(), TruthSchema).default({}),
    constraints: z.record(z.string(), ConstraintSchema).default({}),

    // Blockers: open only + count
    blockers_open: z.record(z.string(), BlockerSchema).default({}),
    resolved_blockers_count: z.number().default(0),

    // Others
    investigations_open: z.record(z.string(), InvestigationSchema).default({}),
    implementation_map_active: z.record(z.string(), ImplementationItemSchema).default({}),
    pointers: z.record(z.string(), PointerEntrySchema).default({}),

    // Compact changelog (top items from last few nodes)
    change_log: z.array(ChangeItemSchema).max(5).default([]),

    // Optional metadata
    retrieval_hint: z.string().optional(),
    staleness_score: z.number().optional(),
});
export type PreambleV3 = z.infer<typeof PreambleV3Schema>;
