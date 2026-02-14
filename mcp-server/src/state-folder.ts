/**
 * Tree Brain - State Folding Logic
 * 
 * Applies delta packets to parent state to create new state.
 * Rules are deterministic:
 * - *_add: union + dedupe + trim + sort
 * - *_remove: remove exact match
 * - goal_update: replace
 * - Always enforce caps to prevent context bloat
 */

import { PromptState, DeltaPacket, LIMITS } from './schemas';

// =============================================================================
// Delta Application
// =============================================================================

/**
 * Apply delta to a string array field.
 * - Add items from `add` array (union, dedupe)
 * - Remove items from `remove` array (exact match)
 * - Trim, dedupe, sort, cap
 */
function applyArrayDelta(
    current: string[],
    add: string[] = [],
    remove: string[] = [],
    maxItems: number
): string[] {
    // Normalize remove set for fast lookup
    const removeSet = new Set(remove.map(s => s.trim().toLowerCase()));
    
    // Start with current, filter out removed items
    let result = current.filter(item => {
        const normalized = item.trim().toLowerCase();
        return !removeSet.has(normalized);
    });
    
    // Add new items
    for (const item of add) {
        const trimmed = item.trim();
        if (trimmed.length > 0) {
            result.push(trimmed);
        }
    }
    
    // Dedupe (case-insensitive, keep first occurrence)
    const seen = new Set<string>();
    result = result.filter(item => {
        const normalized = item.trim().toLowerCase();
        if (seen.has(normalized)) {
            return false;
        }
        seen.add(normalized);
        return true;
    });
    
    // Sort (for determinism) and cap
    result.sort((a, b) => a.localeCompare(b));
    return result.slice(0, maxItems);
}

/**
 * Fold parent state with delta packet to produce new state.
 * This is the core operation of the state machine.
 */
export function foldState(
    parentState: PromptState,
    delta: DeltaPacket,
    newNodeId: string
): PromptState {
    const now = new Date().toISOString();
    
    // Start with a copy of parent state
    const newState: PromptState = {
        node_id: newNodeId,
        goal: parentState.goal,
        constraints: [...parentState.constraints],
        decisions: [...parentState.decisions],
        facts: [...parentState.facts],
        open_questions: [...parentState.open_questions],
        preferences: [...parentState.preferences],
        entities: [...parentState.entities],
        files_touched: [...parentState.files_touched],
        created_at: now,
        updated_at: now,
    };
    
    // Apply goal_update (replace if provided)
    if (delta.goal_update !== undefined) {
        newState.goal = delta.goal_update;
    }
    
    // Apply array deltas
    newState.constraints = applyArrayDelta(
        newState.constraints,
        delta.constraints_add,
        delta.constraints_remove,
        LIMITS.CONSTRAINTS_MAX
    );
    
    newState.decisions = applyArrayDelta(
        newState.decisions,
        delta.decisions_add,
        delta.decisions_remove,
        LIMITS.DECISIONS_MAX
    );
    
    newState.facts = applyArrayDelta(
        newState.facts,
        delta.facts_add,
        delta.facts_remove,
        LIMITS.FACTS_MAX
    );
    
    newState.open_questions = applyArrayDelta(
        newState.open_questions,
        delta.open_questions_add,
        delta.open_questions_remove,
        LIMITS.OPEN_QUESTIONS_MAX
    );
    
    newState.preferences = applyArrayDelta(
        newState.preferences,
        delta.preferences_add,
        delta.preferences_remove,
        LIMITS.PREFERENCES_MAX
    );
    
    newState.entities = applyArrayDelta(
        newState.entities,
        delta.entities_add,
        delta.entities_remove,
        LIMITS.ENTITIES_MAX
    );
    
    newState.files_touched = applyArrayDelta(
        newState.files_touched,
        delta.files_touched_add,
        delta.files_touched_remove,
        LIMITS.FILES_MAX
    );
    
    return newState;
}

// =============================================================================
// V2 State Folding
// =============================================================================

import { 
    ModelSnapshot, 
    DeltaPacket as DeltaPacketType,
    RuntimeStateV2,
    Truth,
    Constraint,
    Blocker,
    Investigation,
    ImplementationItem,
    LIMITS_V2,
    UIDebugState,
    Assumption,
} from './schemas';

/**
 * Apply keyed item array delta (for truths, constraints)
 */
function applyKeyedArrayDelta<T extends { key: string }>(
    current: T[],
    add: T[] = [],
    removeKeys: string[] = [],
    maxItems: number
): T[] {
    // Remove items by key
    let result = current.filter(item => !removeKeys.includes(item.key));
    
    // Add new items (replace if same key exists)
    for (const item of add) {
        result = result.filter(r => r.key !== item.key);
        result.push(item);
    }
    
    // Cap
    return result.slice(0, maxItems);
}

/**
 * Apply ID-based array delta (for blockers, investigations)
 */
function applyIdArrayDelta<T extends { id: string }>(
    current: T[],
    add: T[] = [],
    removeIds: string[] = [],
    maxItems: number
): T[] {
    let result = current.filter(item => !removeIds.includes(item.id));
    
    for (const item of add) {
        result = result.filter(r => r.id !== item.id);
        result.push(item);
    }
    
    return result.slice(0, maxItems);
}

/**
 * V2 Delta Packet for RuntimeStateV2
 */
export interface DeltaPacketV2 {
    // Snapshot fields (for UIDebugState)
    title: string;
    summary: string;
    beliefs?: string[];
    assumptions_candidates?: Assumption[];
    uncertainties?: string[];
    confidence?: number;
    next_actions?: string[];
    
    // RuntimeState delta fields
    intent_update?: string | null;
    truths_add?: Truth[];
    truths_remove?: string[]; // by key
    constraints_add?: Constraint[];
    constraints_remove?: string[]; // by key
    blockers_add?: Blocker[];
    blockers_remove?: string[]; // by id
    investigations_add?: Investigation[];
    investigations_remove?: string[]; // by id
    implementation_add?: ImplementationItem[];
    implementation_remove?: string[]; // by id
    pointers_files_add?: string[];
    pointers_files_remove?: string[];
    pointers_nodes_add?: string[];
    pointers_nodes_remove?: string[];
}

/**
 * Fold V2 parent state with delta to produce new state.
 */
export function foldStateV2(
    parentState: RuntimeStateV2,
    delta: DeltaPacketV2,
    newNodeId: string
): RuntimeStateV2 {
    const now = new Date().toISOString();
    
    const newState: RuntimeStateV2 = {
        node_id: newNodeId,
        schema_version: 2,
        intent: parentState.intent,
        truths: [...parentState.truths],
        constraints: [...parentState.constraints],
        blockers: [...parentState.blockers],
        investigations: [...parentState.investigations],
        implementation_map: [...parentState.implementation_map],
        pointers: {
            files: [...parentState.pointers.files],
            nodes: [...parentState.pointers.nodes],
            urls: [...parentState.pointers.urls],
        },
        created_at: now,
        updated_at: now,
    };
    
    // Apply intent update
    if (delta.intent_update !== undefined) {
        newState.intent = delta.intent_update;
    }
    
    // Apply truths delta
    newState.truths = applyKeyedArrayDelta(
        newState.truths,
        delta.truths_add,
        delta.truths_remove,
        LIMITS_V2.TRUTHS_MAX
    );
    
    // Apply constraints delta
    newState.constraints = applyKeyedArrayDelta(
        newState.constraints,
        delta.constraints_add,
        delta.constraints_remove,
        LIMITS_V2.BLOCKERS_MAX
    );
    
    // Apply blockers delta
    newState.blockers = applyIdArrayDelta(
        newState.blockers,
        delta.blockers_add,
        delta.blockers_remove,
        LIMITS_V2.BLOCKERS_MAX
    );
    
    // Apply investigations delta
    newState.investigations = applyIdArrayDelta(
        newState.investigations,
        delta.investigations_add,
        delta.investigations_remove,
        LIMITS_V2.INVESTIGATIONS_MAX
    );
    
    // Apply implementation delta
    newState.implementation_map = applyIdArrayDelta(
        newState.implementation_map,
        delta.implementation_add,
        delta.implementation_remove,
        LIMITS_V2.IMPLEMENTATION_MAX
    );
    
    // Apply pointers delta
    if (delta.pointers_files_add) {
        newState.pointers.files = [...new Set([...newState.pointers.files, ...delta.pointers_files_add])]
            .slice(0, LIMITS_V2.POINTERS_FILES_MAX);
    }
    if (delta.pointers_files_remove) {
        newState.pointers.files = newState.pointers.files.filter(
            f => !delta.pointers_files_remove!.includes(f)
        );
    }
    if (delta.pointers_nodes_add) {
        newState.pointers.nodes = [...new Set([...newState.pointers.nodes, ...delta.pointers_nodes_add])]
            .slice(0, LIMITS_V2.POINTERS_NODES_MAX);
    }
    if (delta.pointers_nodes_remove) {
        newState.pointers.nodes = newState.pointers.nodes.filter(
            n => !delta.pointers_nodes_remove!.includes(n)
        );
    }
    
    return newState;
}

/**
 * Create UIDebugState from V2 delta
 */
export function createUIDebugState(
    nodeId: string,
    delta: DeltaPacketV2
): UIDebugState {
    return {
        node_id: nodeId,
        assumptions_candidates: delta.assumptions_candidates || [],
        verbose_notes: [],
        confidence: delta.confidence ?? 0.5,
    };
}

// =============================================================================
// V1 Snapshot Creation
// =============================================================================

/**
 * Create a model snapshot from delta packet.
 * Snapshot captures what the model believes/assumes at this point.
 */
export function createSnapshot(
    nodeId: string,
    delta: DeltaPacketType
): ModelSnapshot {
    return {
        node_id: nodeId,
        title: delta.title,
        summary: delta.summary,
        beliefs: delta.beliefs || [],
        assumptions: delta.assumptions || [],
        uncertainties: delta.uncertainties || [],
        confidence: delta.confidence ?? 0.5,
        next_actions: delta.next_actions || [],
        raw_delta: delta as unknown as Record<string, unknown>,
        created_at: new Date().toISOString(),
    };
}

// =============================================================================
// State Validation
// =============================================================================

/**
 * Validate that a state doesn't exceed limits.
 * Returns list of violations (empty if valid).
 */
export function validateState(state: PromptState): string[] {
    const violations: string[] = [];
    
    if (state.goal && state.goal.length > LIMITS.GOAL_MAX) {
        violations.push(`goal exceeds ${LIMITS.GOAL_MAX} chars`);
    }
    if (state.constraints.length > LIMITS.CONSTRAINTS_MAX) {
        violations.push(`constraints exceeds ${LIMITS.CONSTRAINTS_MAX} items`);
    }
    if (state.decisions.length > LIMITS.DECISIONS_MAX) {
        violations.push(`decisions exceeds ${LIMITS.DECISIONS_MAX} items`);
    }
    if (state.facts.length > LIMITS.FACTS_MAX) {
        violations.push(`facts exceeds ${LIMITS.FACTS_MAX} items`);
    }
    if (state.open_questions.length > LIMITS.OPEN_QUESTIONS_MAX) {
        violations.push(`open_questions exceeds ${LIMITS.OPEN_QUESTIONS_MAX} items`);
    }
    if (state.preferences.length > LIMITS.PREFERENCES_MAX) {
        violations.push(`preferences exceeds ${LIMITS.PREFERENCES_MAX} items`);
    }
    if (state.entities.length > LIMITS.ENTITIES_MAX) {
        violations.push(`entities exceeds ${LIMITS.ENTITIES_MAX} items`);
    }
    if (state.files_touched.length > LIMITS.FILES_MAX) {
        violations.push(`files_touched exceeds ${LIMITS.FILES_MAX} items`);
    }
    
    return violations;
}
