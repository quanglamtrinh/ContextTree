/**
 * Tree Brain - Preamble Renderer V2
 * 
 * Renders RuntimeStateV2 into a compacted preamble string.
 * Applies token budget constraints and prioritized dropping.
 * 
 * Budget: ~800 tokens target, 1200 hard cap
 * 
 * Compaction priority (drop last → first):
 * 1. investigations where status='closed'
 * 2. implementation_map where status='done'
 * 3. pointers.urls (drop entirely)
 * 4. pointers.nodes (drop if over budget)
 * 5. investigations where priority='low'
 * 6. Summarize long truths.value (truncate)
 * 7. Summarize long constraints.value
 * 8. blockers where status='resolved' (show count only)
 * 9. Limit pointers.files to top 5
 */

import {
    RuntimeStateV2,
    Truth,
    Constraint,
    Blocker,
    Investigation,
    ImplementationItem,
    LIMITS_V2,
    PromptState,
    LIMITS,
} from './schemas';

// =============================================================================
// Token Estimation (rough approximation)
// =============================================================================

/**
 * Rough token estimation: ~4 chars per token for English
 */
function estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
}

// =============================================================================
// Compaction Helpers
// =============================================================================

function truncateValue(value: string, maxLen: number = 100): string {
    if (value.length <= maxLen) return value;
    return value.slice(0, maxLen - 3) + '...';
}

function groupByDomain(truths: Truth[]): Map<string, Truth[]> {
    const grouped = new Map<string, Truth[]>();
    for (const truth of truths) {
        const domain = truth.domain || 'general';
        if (!grouped.has(domain)) {
            grouped.set(domain, []);
        }
        grouped.get(domain)!.push(truth);
    }
    return grouped;
}

function groupByType(constraints: Constraint[]): Map<string, Constraint[]> {
    const grouped = new Map<string, Constraint[]>();
    for (const constraint of constraints) {
        const type = constraint.type;
        if (!grouped.has(type)) {
            grouped.set(type, []);
        }
        grouped.get(type)!.push(constraint);
    }
    return grouped;
}

// =============================================================================
// Compaction Engine
// =============================================================================

interface CompactionResult {
    state: RuntimeStateV2;
    droppedItems: string[];
    level: 'none' | 'light' | 'heavy';
}

/**
 * Apply compaction to state based on token budget
 */
function compactState(state: RuntimeStateV2, targetTokens: number): CompactionResult {
    const droppedItems: string[] = [];
    let level: 'none' | 'light' | 'heavy' = 'none';
    
    // Clone state to avoid mutation
    const compacted: RuntimeStateV2 = {
        ...state,
        truths: [...state.truths],
        constraints: [...state.constraints],
        blockers: [...state.blockers],
        investigations: [...state.investigations],
        implementation_map: [...state.implementation_map],
        pointers: {
            files: [...state.pointers.files],
            nodes: [...state.pointers.nodes],
            urls: [...state.pointers.urls],
        },
    };
    
    // Check current size
    let currentTokens = estimateTokens(renderPreambleV2(compacted));
    if (currentTokens <= targetTokens) {
        return { state: compacted, droppedItems, level };
    }
    
    level = 'light';
    
    // 1. Drop closed investigations
    const closedInvestigations = compacted.investigations.filter(i => i.status === 'closed');
    if (closedInvestigations.length > 0) {
        compacted.investigations = compacted.investigations.filter(i => i.status === 'open');
        droppedItems.push(`${closedInvestigations.length} closed investigations`);
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    // 2. Drop done implementation items
    const doneItems = compacted.implementation_map.filter(i => i.status === 'done');
    if (doneItems.length > 0) {
        compacted.implementation_map = compacted.implementation_map.filter(i => i.status !== 'done');
        droppedItems.push(`${doneItems.length} completed implementation items`);
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    // 3. Drop URLs
    if (compacted.pointers.urls.length > 0) {
        droppedItems.push(`${compacted.pointers.urls.length} URLs`);
        compacted.pointers.urls = [];
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    // 4. Drop node pointers
    if (compacted.pointers.nodes.length > 0) {
        droppedItems.push(`${compacted.pointers.nodes.length} node refs`);
        compacted.pointers.nodes = [];
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    // 5. Drop low priority investigations
    const lowPriority = compacted.investigations.filter(i => i.priority === 'low');
    if (lowPriority.length > 0) {
        compacted.investigations = compacted.investigations.filter(i => i.priority !== 'low');
        droppedItems.push(`${lowPriority.length} low-priority investigations`);
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    level = 'heavy';
    
    // 6. Truncate long truth values
    for (const truth of compacted.truths) {
        truth.value = truncateValue(truth.value);
    }
    currentTokens = estimateTokens(renderPreambleV2(compacted));
    if (currentTokens <= targetTokens) {
        droppedItems.push('truncated long truths');
        return { state: compacted, droppedItems, level };
    }
    
    // 7. Truncate long constraint values
    for (const constraint of compacted.constraints) {
        constraint.value = truncateValue(constraint.value);
    }
    currentTokens = estimateTokens(renderPreambleV2(compacted));
    if (currentTokens <= targetTokens) {
        droppedItems.push('truncated long constraints');
        return { state: compacted, droppedItems, level };
    }
    
    // 8. Show only resolved blocker count
    const resolvedBlockers = compacted.blockers.filter(b => b.status === 'resolved');
    if (resolvedBlockers.length > 0) {
        compacted.blockers = compacted.blockers.filter(b => b.status === 'open');
        droppedItems.push(`${resolvedBlockers.length} resolved blockers (kept count)`);
        currentTokens = estimateTokens(renderPreambleV2(compacted));
        if (currentTokens <= targetTokens) {
            return { state: compacted, droppedItems, level };
        }
    }
    
    // 9. Limit files to top 5
    if (compacted.pointers.files.length > 5) {
        const dropped = compacted.pointers.files.length - 5;
        compacted.pointers.files = compacted.pointers.files.slice(0, 5);
        droppedItems.push(`${dropped} file pointers`);
    }
    
    return { state: compacted, droppedItems, level };
}

// =============================================================================
// Preamble Rendering
// =============================================================================

/**
 * Render RuntimeStateV2 into preamble text
 */
export function renderPreambleV2(state: RuntimeStateV2): string {
    const lines: string[] = [];
    
    // Objective
    lines.push('# Objective');
    if (state.intent) {
        lines.push(`Intent: ${state.intent}`);
    } else {
        lines.push('Intent: Not defined yet');
    }
    lines.push('');
    
    // Established Truths (grouped by domain)
    if (state.truths.length > 0) {
        lines.push('# Established Truths');
        const grouped = groupByDomain(state.truths);
        for (const [domain, truths] of grouped) {
            if (grouped.size > 1) {
                lines.push(`## ${domain}`);
            }
            for (const truth of truths) {
                lines.push(`- ${truth.value}`);
            }
        }
        lines.push('');
    }
    
    // Constraints (grouped by type)
    if (state.constraints.length > 0) {
        lines.push('# Constraints');
        const grouped = groupByType(state.constraints);
        for (const [type, constraints] of grouped) {
            if (grouped.size > 1) {
                lines.push(`## ${type}`);
            }
            for (const constraint of constraints) {
                lines.push(`- ${constraint.value}`);
            }
        }
        lines.push('');
    }
    
    // Blockers (open only)
    const openBlockers = state.blockers.filter(b => b.status === 'open');
    if (openBlockers.length > 0) {
        lines.push('# Blockers');
        for (const blocker of openBlockers) {
            lines.push(`- [BLOCKING] ${blocker.description}`);
        }
        const resolvedCount = state.blockers.length - openBlockers.length;
        if (resolvedCount > 0) {
            lines.push(`(${resolvedCount} resolved)`);
        }
        lines.push('');
    }
    
    // Investigations (open, high/medium priority)
    const activeInvestigations = state.investigations.filter(
        i => i.status === 'open' && i.priority !== 'low'
    );
    if (activeInvestigations.length > 0) {
        lines.push('# Open Questions');
        for (const inv of activeInvestigations) {
            const priority = inv.priority === 'high' ? '[!]' : '';
            lines.push(`- ${priority} ${inv.question}`);
        }
        lines.push('');
    }
    
    // In Progress (implementation_map)
    const inProgress = state.implementation_map.filter(i => i.status === 'in_progress');
    if (inProgress.length > 0) {
        lines.push('# In Progress');
        for (const item of inProgress) {
            const file = item.file_path ? ` (${item.file_path})` : '';
            lines.push(`- ${item.description}${file}`);
        }
        lines.push('');
    }
    
    // Pointers (files only, limited)
    if (state.pointers.files.length > 0) {
        lines.push('# Active Files');
        const files = state.pointers.files.slice(0, 5);
        for (const file of files) {
            lines.push(`- ${file}`);
        }
        if (state.pointers.files.length > 5) {
            lines.push(`(+${state.pointers.files.length - 5} more)`);
        }
        lines.push('');
    }
    
    return lines.join('\n').trim();
}

// =============================================================================
// Main Export: Render with Compaction
// =============================================================================

export interface PreambleResult {
    preamble: string;
    tokens: number;
    compacted: boolean;
    droppedItems: string[];
    level: 'none' | 'light' | 'heavy';
}

/**
 * Render preamble with automatic compaction if over budget
 */
export function renderPreambleWithBudget(
    state: RuntimeStateV2,
    targetTokens: number = LIMITS_V2.PREAMBLE_TARGET_TOKENS
): PreambleResult {
    // First try without compaction
    const initial = renderPreambleV2(state);
    const initialTokens = estimateTokens(initial);
    
    if (initialTokens <= targetTokens) {
        return {
            preamble: initial,
            tokens: initialTokens,
            compacted: false,
            droppedItems: [],
            level: 'none',
        };
    }
    
    // Apply compaction
    const { state: compacted, droppedItems, level } = compactState(state, targetTokens);
    const preamble = renderPreambleV2(compacted);
    const tokens = estimateTokens(preamble);
    
    return {
        preamble,
        tokens,
        compacted: true,
        droppedItems,
        level,
    };
}

// =============================================================================
// Fallback Preamble (for missing state)
// =============================================================================

export function renderFallbackPreambleV2(nodeId: string): string {
    return `# Objective
Intent: Not defined yet

# Context
Node: ${nodeId}
No state has been established yet.
`;
}

// =============================================================================
// V1 Compatibility: Render old PromptState
// =============================================================================

/**
 * Render V1 PromptState into preamble text (backward compatibility)
 */
export function renderPreamble(state: PromptState): string {
    const lines: string[] = [];
    
    // Objective
    lines.push('# Objective');
    if (state.goal) {
        lines.push(`Goal: ${state.goal}`);
    } else {
        lines.push('Goal: Not defined yet');
    }
    lines.push('');
    
    // Decisions
    if (state.decisions && state.decisions.length > 0) {
        lines.push('# Decisions');
        for (const decision of state.decisions) {
            lines.push(`- ${decision}`);
        }
        lines.push('');
    }
    
    // Known Facts
    if (state.facts && state.facts.length > 0) {
        lines.push('# Known Facts');
        for (const fact of state.facts) {
            lines.push(`- ${fact}`);
        }
        lines.push('');
    }
    
    // Constraints
    if (state.constraints && state.constraints.length > 0) {
        lines.push('# Constraints');
        for (const constraint of state.constraints) {
            lines.push(`- ${constraint}`);
        }
        lines.push('');
    }
    
    // Open Questions
    if (state.open_questions && state.open_questions.length > 0) {
        lines.push('# Open Questions');
        for (const question of state.open_questions) {
            lines.push(`- ${question}`);
        }
        lines.push('');
    }
    
    return lines.join('\n').trim();
}

/**
 * Render fallback preamble (V1 compatibility)
 */
export function renderFallbackPreamble(nodeId: string): string {
    return `# Objective
Goal: Not defined yet

# Context
Node: ${nodeId}
No context has been established yet.
`;
}
