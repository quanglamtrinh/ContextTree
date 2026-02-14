/**
 * Tree Brain - Preamble Builder V3
 * 
 * Builds compact PreambleV3 from RuntimeStateV3 with token budget (~800 tokens).
 * Compaction priority:
 * 1. Never drop: intent, open blockers
 * 2. Drop first: resolved blockers (keep count), done items, closed investigations
 * 3. Drop next: low-priority investigations, URLs
 * 4. Truncate: long values
 */

import {
    RuntimeStateV3,
    PreambleV3,
    NodeChangeSummary,
    ChangeItem,
    Truth,
    Constraint,
    Blocker,
    Investigation,
    ImplementationItem,
    PointerEntry,
} from './schemas';

// =============================================================================
// Token Estimation
// =============================================================================

/**
 * Rough token estimation: ~4 chars per token
 */
function estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
}

function estimateObjectTokens(obj: any): number {
    return estimateTokens(JSON.stringify(obj));
}

// =============================================================================
// Compaction Helpers
// =============================================================================

/**
 * Filter Record to only open/active items
 */
function filterOpen<T extends { status: string }>(
    record: Record<string, T>
): Record<string, T> {
    const result: Record<string, T> = {};
    for (const [key, value] of Object.entries(record)) {
        if (value.status === 'open') {
            result[key] = value;
        }
    }
    return result;
}

/**
 * Count resolved/closed items
 */
function countResolved<T extends { status: string }>(
    record: Record<string, T>
): number {
    return Object.values(record).filter(v => v.status === 'resolved' || v.status === 'closed').length;
}

/**
 * Filter investigations by priority
 */
function filterInvestigationsByPriority(
    investigations: Record<string, Investigation>,
    excludePriority?: 'low'
): Record<string, Investigation> {
    const result: Record<string, Investigation> = {};
    for (const [id, inv] of Object.entries(investigations)) {
        if (inv.status === 'open' && inv.priority !== excludePriority) {
            result[id] = inv;
        }
    }
    return result;
}

/**
 * Filter implementation map by status
 */
function filterImplementationByStatus(
    map: Record<string, ImplementationItem>,
    statuses: Array<'planned' | 'in_progress' | 'done'>
): Record<string, ImplementationItem> {
    const result: Record<string, ImplementationItem> = {};
    for (const [id, item] of Object.entries(map)) {
        if (statuses.includes(item.status)) {
            result[id] = item;
        }
    }
    return result;
}

/**
 * Filter pointers by type
 */
function filterPointersByType(
    pointers: Record<string, PointerEntry>,
    types: Array<'file' | 'node' | 'url'>
): Record<string, PointerEntry> {
    const result: Record<string, PointerEntry> = {};
    for (const [key, pointer] of Object.entries(pointers)) {
        if (types.includes(pointer.type)) {
            result[key] = pointer;
        }
    }
    return result;
}

/**
 * Truncate long values in Record
 */
function truncateRecordValues<T extends { value?: string; description?: string; question?: string }>(
    record: Record<string, T>,
    maxLen: number = 80
): Record<string, T> {
    const result: Record<string, T> = {};
    for (const [key, item] of Object.entries(record)) {
        const truncated = { ...item };
        if (truncated.value && truncated.value.length > maxLen) {
            truncated.value = truncated.value.slice(0, maxLen - 3) + '...';
        }
        if (truncated.description && truncated.description.length > maxLen) {
            truncated.description = truncated.description.slice(0, maxLen - 3) + '...';
        }
        if (truncated.question && truncated.question.length > maxLen) {
            truncated.question = truncated.question.slice(0, maxLen - 3) + '...';
        }
        result[key] = truncated;
    }
    return result;
}

/**
 * Take first N items from Record
 */
function takeFirst<T>(record: Record<string, T>, n: number): Record<string, T> {
    const result: Record<string, T> = {};
    let count = 0;
    for (const [key, value] of Object.entries(record)) {
        if (count >= n) break;
        result[key] = value;
        count++;
    }
    return result;
}

// =============================================================================
// Preamble Builder
// =============================================================================

export interface PreambleBuildOptions {
    targetTokens?: number;
    includeChangelog?: boolean;
    recentChanges?: ChangeItem[];
}

/**
 * Build compact PreambleV3 from RuntimeStateV3
 */
export function buildPreambleV3(
    state: RuntimeStateV3,
    activeBranch: string,
    options: PreambleBuildOptions = {}
): PreambleV3 {
    const targetTokens = options.targetTokens || 800;
    const includeChangelog = options.includeChangelog !== false;
    const recentChanges = options.recentChanges || [];

    // Start with full state
    let preamble: PreambleV3 = {
        version: '3.0',
        node_id: state.node_id,
        parent_id: null, // Will be set by caller
        active_branch: activeBranch,

        intent: state.intent,
        truths: { ...state.truths },
        constraints: { ...state.constraints },

        blockers_open: filterOpen(state.blockers),
        resolved_blockers_count: countResolved(state.blockers),

        investigations_open: filterInvestigationsByPriority(state.investigations),
        implementation_map_active: filterImplementationByStatus(state.implementation_map, ['planned', 'in_progress']),
        pointers: { ...state.pointers },

        change_log: includeChangelog ? recentChanges.slice(0, 5) : [],
    };

    // Estimate tokens
    let currentTokens = estimateObjectTokens(preamble);

    // If under budget, return as-is
    if (currentTokens <= targetTokens) {
        return preamble;
    }

    // Compaction phase 1: Drop low-priority investigations
    preamble.investigations_open = filterInvestigationsByPriority(state.investigations, 'low');
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 2: Drop URL pointers
    preamble.pointers = filterPointersByType(state.pointers, ['file', 'node']);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 3: Limit change_log
    if (preamble.change_log.length > 3) {
        preamble.change_log = preamble.change_log.slice(0, 3);
        currentTokens = estimateObjectTokens(preamble);
        if (currentTokens <= targetTokens) return preamble;
    }

    // Compaction phase 4: Truncate long values in truths
    preamble.truths = truncateRecordValues(state.truths, 80);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 5: Truncate long values in constraints
    preamble.constraints = truncateRecordValues(state.constraints, 80);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 6: Limit investigations to top 5
    preamble.investigations_open = takeFirst(preamble.investigations_open, 5);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 7: Limit truths to top 10
    preamble.truths = takeFirst(preamble.truths, 10);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 8: Limit constraints to top 8
    preamble.constraints = takeFirst(preamble.constraints, 8);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 9: Limit pointers to top 5 files
    const filePointers = filterPointersByType(preamble.pointers, ['file']);
    preamble.pointers = takeFirst(filePointers, 5);
    currentTokens = estimateObjectTokens(preamble);
    if (currentTokens <= targetTokens) return preamble;

    // Compaction phase 10: Truncate intent if too long
    if (preamble.intent && preamble.intent.length > 150) {
        preamble.intent = preamble.intent.slice(0, 147) + '...';
    }

    // Final check - if still over, we've done our best
    return preamble;
}

// =============================================================================
// Change Log Builder
// =============================================================================

/**
 * Extract top N changes from NodeChangeSummary for preamble.change_log
 */
export function extractTopChanges(
    summary: NodeChangeSummary,
    maxItems: number = 5
): ChangeItem[] {
    const allChanges: ChangeItem[] = [];

    // Priority order:
    // 1. Intent changes
    // 2. Blocker resolved
    // 3. High-priority investigations
    // 4. Truths added
    // 5. Constraints added

    // Intent changes (highest priority)
    const intentChanges = summary.changed.filter(c => c.kind === 'intent');
    allChanges.push(...intentChanges);

    // Blocker resolved
    const blockerResolved = summary.changed.filter(
        c => c.kind === 'blocker' && c.change_type === 'resolved'
    );
    allChanges.push(...blockerResolved);

    // New blockers
    const blockersAdded = summary.added.filter(c => c.kind === 'blocker');
    allChanges.push(...blockersAdded);

    // High-priority investigations
    const highPriorityInv = summary.added.filter(
        c => c.kind === 'investigation' && c.priority_after === 3
    );
    allChanges.push(...highPriorityInv);

    // Truths added (decisions first, then facts)
    const decisionsAdded = summary.added.filter(
        c => c.kind === 'truth' && c.domain === 'architecture'
    );
    allChanges.push(...decisionsAdded);

    const factsAdded = summary.added.filter(
        c => c.kind === 'truth' && c.domain !== 'architecture'
    );
    allChanges.push(...factsAdded);

    // Constraints added
    const constraintsAdded = summary.added.filter(c => c.kind === 'constraint');
    allChanges.push(...constraintsAdded);

    // Return top N
    return allChanges.slice(0, maxItems);
}
