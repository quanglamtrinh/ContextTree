/**
 * Tree Brain - State Utilities for V3
 * 
 * Utilities for:
 * - Slugify text → key
 * - Compute diff between RuntimeStateV3
 * - Convert v1 delta → v3 internal ops
 */

import {
    RuntimeStateV3,
    NodeChangeSummary,
    ChangeItem,
    Truth,
    Constraint,
    Blocker,
    Investigation,
    ImplementationItem,
    PointerEntry,
    DeltaPacket,
} from './schemas';

// =============================================================================
// Slugify - text → key
// =============================================================================

/**
 * Convert text to slug (lowercase, dash-separated, max 32 chars)
 */
export function slugify(text: string, maxLength: number = 32): string {
    return text
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLength);
}

/**
 * Generate truth key from text and domain
 */
export function generateTruthKey(text: string, domain: string = 'fact'): string {
    const slug = slugify(text);
    return `${domain}.${slug}`;
}

/**
 * Generate constraint key from text and type
 */
export function generateConstraintKey(text: string, type: string = 'tech'): string {
    const slug = slugify(text);
    return `${type}.${slug}`;
}

/**
 * Generate pointer key from type and path
 */
export function generatePointerKey(type: 'file' | 'node' | 'url', path: string): string {
    return `${type}:${path}`;
}

/**
 * Generate server ID for blockers/investigations/work_items
 */
export function generateServerId(prefix: string): string {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 8);
    return `${prefix}_${timestamp}${random}`;
}

// =============================================================================
// Diff Computation
// =============================================================================

/**
 * Compute diff between two RuntimeStateV3
 */
export function computeStateDiff(
    prev: RuntimeStateV3,
    next: RuntimeStateV3
): NodeChangeSummary {
    const added: ChangeItem[] = [];
    const changed: ChangeItem[] = [];

    // Intent diff
    if (prev.intent !== next.intent) {
        changed.push({
            kind: 'intent',
            change_type: 'updated',
            before: prev.intent || '',
            after: next.intent || '',
        });
    }

    // Truths diff (keyed)
    diffKeyedMap(
        prev.truths,
        next.truths,
        'truth',
        (t) => t.value,
        (t) => ({ domain: t.domain }),
        added,
        changed
    );

    // Constraints diff (keyed)
    diffKeyedMap(
        prev.constraints,
        next.constraints,
        'constraint',
        (c) => c.value,
        (c) => ({ constraint_type: c.type }),
        added,
        changed
    );

    // Blockers diff (ID-based)
    diffIdMap(
        prev.blockers,
        next.blockers,
        'blocker',
        (b) => b.description,
        (b) => ({
            status_before: undefined,
            status_after: b.status,
        }),
        (prevB, nextB) => {
            if (prevB.status !== nextB.status) {
                return {
                    change_type: nextB.status === 'resolved' ? 'resolved' : 'status_changed',
                    status_before: prevB.status,
                    status_after: nextB.status,
                };
            }
            if (prevB.description !== nextB.description) {
                return { change_type: 'updated' };
            }
            return null;
        },
        added,
        changed
    );

    // Investigations diff (ID-based)
    diffIdMap(
        prev.investigations,
        next.investigations,
        'investigation',
        (i) => i.question,
        (i) => ({
            status_before: undefined,
            status_after: i.status,
            priority_after: i.priority === 'high' ? 3 : i.priority === 'medium' ? 2 : 1,
        }),
        (prevI, nextI) => {
            if (prevI.status !== nextI.status) {
                return {
                    change_type: 'status_changed',
                    status_before: prevI.status,
                    status_after: nextI.status,
                };
            }
            if (prevI.question !== nextI.question || prevI.priority !== nextI.priority) {
                return { change_type: 'updated' };
            }
            return null;
        },
        added,
        changed
    );

    // Implementation map diff (ID-based)
    diffIdMap(
        prev.implementation_map,
        next.implementation_map,
        'work_item',
        (w) => w.description,
        (w) => ({
            status_after: w.status,
        }),
        (prevW, nextW) => {
            if (prevW.status !== nextW.status) {
                return {
                    change_type: 'status_changed',
                    status_before: prevW.status,
                    status_after: nextW.status,
                };
            }
            if (prevW.description !== nextW.description) {
                return { change_type: 'updated' };
            }
            return null;
        },
        added,
        changed
    );

    // Pointers diff (keyed by path)
    diffKeyedMap(
        prev.pointers,
        next.pointers,
        'pointer',
        (p) => p.path,
        (p) => ({ pointer_type: p.type, path: p.path }),
        added,
        changed
    );

    return { added, changed };
}

/**
 * Diff keyed map (truths/constraints/pointers)
 */
function diffKeyedMap<T>(
    prev: Record<string, T>,
    next: Record<string, T>,
    kind: 'truth' | 'constraint' | 'pointer',
    getValue: (item: T) => string,
    getMetadata: (item: T) => Partial<ChangeItem>,
    added: ChangeItem[],
    changed: ChangeItem[]
): void {
    const prevKeys = new Set(Object.keys(prev));
    const nextKeys = new Set(Object.keys(next));

    // Added
    for (const key of nextKeys) {
        if (!prevKeys.has(key)) {
            added.push({
                kind,
                change_type: 'added',
                key,
                after: getValue(next[key]),
                ...getMetadata(next[key]),
            });
        }
    }

    // Changed or removed
    for (const key of prevKeys) {
        if (!nextKeys.has(key)) {
            // Removed
            changed.push({
                kind,
                change_type: 'removed',
                key,
                before: getValue(prev[key]),
                ...getMetadata(prev[key]),
            });
        } else {
            // Check if value changed
            const prevValue = getValue(prev[key]);
            const nextValue = getValue(next[key]);
            if (prevValue !== nextValue) {
                changed.push({
                    kind,
                    change_type: 'updated',
                    key,
                    before: prevValue,
                    after: nextValue,
                    ...getMetadata(next[key]),
                });
            }
        }
    }
}

/**
 * Diff ID-based map (blockers/investigations/implementation_map)
 */
function diffIdMap<T>(
    prev: Record<string, T>,
    next: Record<string, T>,
    kind: 'blocker' | 'investigation' | 'work_item',
    getValue: (item: T) => string,
    getMetadata: (item: T) => Partial<ChangeItem>,
    detectChange: (prevItem: T, nextItem: T) => { change_type: ChangeItem['change_type']; status_before?: string; status_after?: string } | null,
    added: ChangeItem[],
    changed: ChangeItem[]
): void {
    const prevIds = new Set(Object.keys(prev));
    const nextIds = new Set(Object.keys(next));

    // Added
    for (const id of nextIds) {
        if (!prevIds.has(id)) {
            added.push({
                kind,
                change_type: 'added',
                id,
                after: getValue(next[id]),
                ...getMetadata(next[id]),
            });
        }
    }

    // Changed
    for (const id of prevIds) {
        if (nextIds.has(id)) {
            const changeInfo = detectChange(prev[id], next[id]);
            if (changeInfo) {
                changed.push({
                    kind,
                    change_type: changeInfo.change_type,
                    id,
                    before: getValue(prev[id]),
                    after: getValue(next[id]),
                    status_before: changeInfo.status_before,
                    status_after: changeInfo.status_after,
                    ...getMetadata(next[id]),
                });
            }
        }
    }
}

// =============================================================================
// V1 Delta → V3 Internal Ops
// =============================================================================

export interface InternalOps {
    intent_update?: string | null;
    truths_upsert: Record<string, Truth>;
    truths_remove: string[];
    constraints_upsert: Record<string, Constraint>;
    constraints_remove: string[];
    blockers_add: Record<string, Blocker>;
    blockers_resolve: string[];
    investigations_add: Record<string, Investigation>;
    investigations_close: string[];
    implementation_map_add: Record<string, ImplementationItem>;
    pointers_add: Record<string, PointerEntry>;
    pointers_remove: string[];
}

/**
 * Convert v1 DeltaPacket to v3 InternalOps
 */
export function convertDeltaToOps(delta: DeltaPacket): InternalOps {
    const now = new Date().toISOString();
    const ops: InternalOps = {
        truths_upsert: {},
        truths_remove: [],
        constraints_upsert: {},
        constraints_remove: [],
        blockers_add: {},
        blockers_resolve: [],
        investigations_add: {},
        investigations_close: [],
        implementation_map_add: {},
        pointers_add: {},
        pointers_remove: [],
    };

    // Intent
    if (delta.goal_update !== undefined) {
        ops.intent_update = delta.goal_update;
    }

    // Facts → truths (domain="fact")
    if (delta.facts_add && delta.facts_add.length > 0) {
        for (const fact of delta.facts_add) {
            const key = generateTruthKey(fact, 'fact');
            ops.truths_upsert[key] = {
                key,
                value: fact,
                domain: 'general',
                source: 'model',
            };
        }
    }

    // Decisions → truths (domain="decision")
    if (delta.decisions_add && delta.decisions_add.length > 0) {
        for (const decision of delta.decisions_add) {
            const key = generateTruthKey(decision, 'decision');
            ops.truths_upsert[key] = {
                key,
                value: decision,
                domain: 'architecture',
                source: 'model',
            };
        }
    }

    // Beliefs → truths (domain="belief")
    if (delta.beliefs && delta.beliefs.length > 0) {
        for (const belief of delta.beliefs) {
            const key = generateTruthKey(belief, 'belief');
            ops.truths_upsert[key] = {
                key,
                value: belief,
                domain: 'general',
                source: 'model',
            };
        }
    }

    // Uncertainties → investigations
    if (delta.uncertainties && delta.uncertainties.length > 0) {
        for (const uncertainty of delta.uncertainties) {
            const id = generateServerId('inv');
            ops.investigations_add[id] = {
                id,
                question: uncertainty,
                priority: 'medium',
                status: 'open',
            };
        }
    }

    // Files touched → pointers
    if (delta.files_touched_add && delta.files_touched_add.length > 0) {
        for (const file of delta.files_touched_add) {
            const key = generatePointerKey('file', file);
            ops.pointers_add[key] = {
                type: 'file',
                path: file,
                created_at: now,
            };
        }
    }

    // Constraints
    if (delta.constraints_add && delta.constraints_add.length > 0) {
        for (const constraint of delta.constraints_add) {
            const key = generateConstraintKey(constraint, 'tech');
            ops.constraints_upsert[key] = {
                key,
                value: constraint,
                type: 'technical',
                source: 'model',
            };
        }
    }

    return ops;
}

/**
 * Apply InternalOps to prev state to create next state
 */
export function applyOps(prev: RuntimeStateV3, ops: InternalOps): RuntimeStateV3 {
    const next: RuntimeStateV3 = {
        ...prev,
        updated_at: new Date().toISOString(),

        // Deep clone Record objects
        truths: { ...prev.truths },
        constraints: { ...prev.constraints },
        blockers: { ...prev.blockers },
        investigations: { ...prev.investigations },
        implementation_map: { ...prev.implementation_map },
        pointers: { ...prev.pointers },
    };

    // Intent
    if (ops.intent_update !== undefined) {
        next.intent = ops.intent_update;
    }

    // Truths
    for (const [key, truth] of Object.entries(ops.truths_upsert)) {
        next.truths[key] = truth;
    }
    for (const key of ops.truths_remove) {
        delete next.truths[key];
    }

    // Constraints
    for (const [key, constraint] of Object.entries(ops.constraints_upsert)) {
        next.constraints[key] = constraint;
    }
    for (const key of ops.constraints_remove) {
        delete next.constraints[key];
    }

    // Blockers
    for (const [id, blocker] of Object.entries(ops.blockers_add)) {
        next.blockers[id] = blocker;
    }
    for (const id of ops.blockers_resolve) {
        if (next.blockers[id]) {
            next.blockers[id] = {
                ...next.blockers[id],
                status: 'resolved',
                resolved_at: new Date().toISOString(),
            };
        }
    }

    // Investigations
    for (const [id, investigation] of Object.entries(ops.investigations_add)) {
        next.investigations[id] = investigation;
    }
    for (const id of ops.investigations_close) {
        if (next.investigations[id]) {
            next.investigations[id] = {
                ...next.investigations[id],
                status: 'closed',
            };
        }
    }

    // Implementation map
    for (const [id, work_item] of Object.entries(ops.implementation_map_add)) {
        next.implementation_map[id] = work_item;
    }

    // Pointers
    for (const [key, pointer] of Object.entries(ops.pointers_add)) {
        next.pointers[key] = pointer;
    }
    for (const key of ops.pointers_remove) {
        delete next.pointers[key];
    }

    return next;
}
