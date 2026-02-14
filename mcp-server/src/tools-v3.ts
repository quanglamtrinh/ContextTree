/**
 * Tree Brain - Tool Handlers V3
 * 
 * New tool handlers for v3 pipeline:
 * - get_prompt_preamble_v3: Returns PreambleV3 (Record-keyed)
 * - commit_node_update_v3: v1 delta → v3 state → diff → persist
 */

import { StateStorage } from './state-storage';
import { createSnapshot } from './state-folder';
import {
    DeltaPacket,
    DeltaPacketSchema,
    CommitNodeUpdateRequestSchema,
    GetPromptPreambleRequestSchema,
    RuntimeStateV3,
    PreambleV3,
    NodeChangeSummary,
    ToolResponse,
    CommitNodeUpdateResponse,
    CommitSkippedResponse,
    GetPromptPreambleResponse,
    ERROR_CODES,
    createError,
    NodeMetadata,
} from './schemas';
import {
    convertDeltaToOps,
    applyOps,
    computeStateDiff,
    InternalOps,
} from './state-utils-v3';
import {
    buildPreambleV3,
    extractTopChanges,
} from './preamble-builder-v3';

// =============================================================================
// V3 Tool Handlers
// =============================================================================

export class ToolHandlersV3 {
    private storage: StateStorage;

    constructor(storage: StateStorage) {
        this.storage = storage;
    }

    /**
     * get_prompt_preamble_v3 - Returns PreambleV3 (Record-keyed)
     */
    async getPromptPreambleV3(args: unknown): Promise<any> {
        try {
            const parsed = GetPromptPreambleRequestSchema.parse(args);
            const branch = parsed.branch || 'main';

            // 1. Get current HEAD
            const store = await this.storage.readBranchStore();
            const branchRef = store.branches.find(b => b.name === branch);
            if (!branchRef) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Branch '${branch}' not found`,
                    false,
                    { branch },
                    'Branch does not exist'
                );
            }

            const headNodeId = branchRef.head_node_id;

            // 2. Read node metadata
            const node = await this.storage.readNode(headNodeId);
            if (!node) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Node ${headNodeId} not found`,
                    false,
                    { node_id: headNodeId }
                );
            }

            // 3. Read v3 state
            let stateV3 = await this.storage.readStateV3(headNodeId);

            if (!stateV3) {
                // Fallback: check if root node, create initial v3 state
                if (headNodeId === 'NODE_root') {
                    stateV3 = await this.createInitialV3State(headNodeId);
                    await this.storage.writeStateV3(headNodeId, stateV3);
                } else {
                    return createError(
                        ERROR_CODES.STATE_NOT_FOUND,
                        `V3 state for node ${headNodeId} not found`,
                        false
                    );
                }
            }

            // 4. Read recent diffs for change_log
            const diff = await this.storage.readDiff(headNodeId);
            const recentChanges = diff ? extractTopChanges(diff, 3) : [];

            // 5. Build preamble
            const preamble = buildPreambleV3(
                stateV3,
                branch,
                {
                    targetTokens: 800,
                    includeChangelog: true,
                    recentChanges,
                }
            );
            preamble.parent_id = node.parent_node_id;

            // 6. Persist preamble for caching
            await this.storage.writePreambleV3(headNodeId, preamble);

            return {
                ok: true,
                head_node_id: headNodeId,
                preamble_v3: preamble,
                branch_rev: node.rev,
            };
        } catch (err) {
            return this.handleError(err, 'get_prompt_preamble_v3');
        }
    }

    /**
     * commit_node_update_v3 - v1 delta → v3 state → diff → persist
     */
    async commitNodeUpdateV3(args: unknown): Promise<ToolResponse> {
        let release: (() => Promise<void>) | null = null;

        try {
            // 1. Parse and validate
            const parsed = CommitNodeUpdateRequestSchema.parse(args);
            const branch = parsed.branch || 'main';
            const turnId = parsed.turn_id;
            const expectedParentId = parsed.expected_parent_id;
            const delta = DeltaPacketSchema.parse(parsed.delta_packet);

            // 2. Idempotency check
            const existingNodeId = await this.storage.isCommitted(turnId);
            if (existingNodeId) {
                return {
                    ok: true,
                    skipped: true,
                    reason: 'duplicate_turn',
                    node_id: existingNodeId,
                    turn_id: turnId,
                } as CommitSkippedResponse;
            }

            // 3. Acquire lock
            try {
                release = await this.storage.acquireLock('head');
            } catch {
                return createError(
                    ERROR_CODES.HEAD_LOCK_FAILED,
                    'Could not acquire HEAD lock',
                    true
                );
            }

            // 4. Read current HEAD
            const store = await this.storage.readBranchStore();
            const branchRef = store.branches.find(b => b.name === branch);
            if (!branchRef) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Branch '${branch}' not found`,
                    false
                );
            }
            const currentHead = branchRef.head_node_id;

            // 5. Conflict check
            if (currentHead !== expectedParentId) {
                return createError(
                    ERROR_CODES.CONFLICT,
                    'HEAD changed since READ',
                    true,
                    {
                        expected_parent_id: expectedParentId,
                        actual_head: currentHead,
                    },
                    'Call get_prompt_preamble_v3() again, then retry with SAME turn_id and updated expected_parent_id.'
                );
            }

            // 6. Load parent state
            const parentState = await this.storage.readStateV3(currentHead);
            if (!parentState) {
                return createError(
                    ERROR_CODES.STATE_NOT_FOUND,
                    `V3 state for parent ${currentHead} not found`,
                    false
                );
            }

            const parentNode = await this.storage.readNode(currentHead);
            if (!parentNode) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Parent node ${currentHead} not found`,
                    false
                );
            }

            // 7. Convert v1 delta → v3 ops
            const ops = convertDeltaToOps(delta);

            // 8. Apply ops to create new state
            const newNodeId = this.storage.generateNodeId();
            const newState = applyOps(parentState, ops);
            newState.node_id = newNodeId;

            // 9. Compute diff
            const diff = computeStateDiff(parentState, newState);

            // 10. Build change_log for preamble
            const topChanges = extractTopChanges(diff, 3);

            // 11. Build preamble
            const preamble = buildPreambleV3(newState, branch, {
                targetTokens: 800,
                includeChangelog: true,
                recentChanges: topChanges,
            });
            preamble.parent_id = currentHead;

            // 12. Create node metadata
            const newNode: NodeMetadata = {
                node_id: newNodeId,
                parent_node_id: currentHead,
                branch,
                rev: parentNode.rev + 1,
                created_at: new Date().toISOString(),
            };

            // 13. Atomic persist (order matters)
            const now = new Date().toISOString();
            const snapshot = createSnapshot(newNodeId, delta);

            await this.storage.writeNode(newNodeId, newNode);
            await this.storage.writeStateV3(newNodeId, newState);
            await this.storage.writeSnapshot(newNodeId, snapshot);
            await this.storage.writeDiff(newNodeId, diff);
            await this.storage.writePreambleV3(newNodeId, preamble);

            // Journal (crash recovery)
            await this.storage.appendCommitJournal({
                node_id: newNodeId,
                parent_id: currentHead,
                branch,
                title: delta.title,
                ts: now,
            });

            // Update branch HEAD
            await this.storage.updateBranchHead(branch, newNodeId);

            // Mark turn committed
            await this.storage.markCommitted(turnId, newNodeId);

            // Audit log
            await this.storage.appendAuditLog({
                action: 'commit_node_update_v3',
                turn_id: turnId,
                node_id: newNodeId,
                parent_id: currentHead,
                branch,
                rev: newNode.rev,
                title: delta.title,
                added_count: diff.added.length,
                changed_count: diff.changed.length,
            });

            return {
                ok: true,
                node_id: newNodeId,
                parent_id: currentHead,
                branch_rev: newNode.rev,
            } as CommitNodeUpdateResponse;

        } catch (err) {
            return this.handleError(err, 'commit_node_update_v3');
        } finally {
            if (release) {
                await release();
            }
        }
    }

    /**
     * Create initial v3 state for root node
     */
    private async createInitialV3State(nodeId: string): Promise<RuntimeStateV3> {
        const now = new Date().toISOString();
        return {
            node_id: nodeId,
            schema_version: 3,
            intent: null,
            truths: {},
            constraints: {},
            blockers: {},
            investigations: {},
            implementation_map: {},
            pointers: {},
            created_at: now,
            updated_at: now,
        };
    }

    /**
     * Error handler
     */
    private handleError(err: unknown, toolName: string): any {
        if (err instanceof Error) {
            console.error(`[${toolName}] Error:`, err.message);
            return createError(
                ERROR_CODES.INTERNAL_ERROR,
                err.message,
                false,
                { tool: toolName }
            );
        }
        return createError(
            ERROR_CODES.INTERNAL_ERROR,
            'Unknown error',
            false,
            { tool: toolName }
        );
    }
}
