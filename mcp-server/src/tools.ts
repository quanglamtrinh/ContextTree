/**
 * Tree Brain - MCP Tool Handlers
 * 
 * Two main tools:
 * 1. get_prompt_preamble: READ - get context preamble for model
 * 2. commit_node_update: WRITE - commit delta and create new node
 */

import { ZodError } from 'zod';
import { StateStorage } from './state-storage';
import { foldState, createSnapshot } from './state-folder';
import { renderPreamble, renderFallbackPreamble } from './preamble-renderer';
import {
    NodeMetadata,
    DeltaPacket,
    DeltaPacketSchema,
    GetPromptPreambleRequestSchema,
    CommitNodeUpdateRequestSchema,
    GetPromptPreambleResponse,
    CommitNodeUpdateResponse,
    // V2 types
    ApplyUserPatchRequestSchema,
    ApplyUserPatchRequest,
    ApplyUserPatchResponse,
    CheckoutNodeRequestSchema,
    CheckoutNodeRequest,
    CheckoutNodeResponse,
    RuntimeStateV2,
    UIDebugState,
    Constraint,
    Truth,
    NodeMetadataV2,
    CommitSkippedResponse,
    StructuredError,
    ERROR_CODES,
    createError,
    LIMITS,
} from './schemas';

// =============================================================================
// Helper: Check if delta has real changes
// =============================================================================
function hasRealChanges(delta: DeltaPacket): boolean {
    // Check goal change
    if (delta.goal_update !== undefined && delta.goal_update !== null) {
        return true;
    }

    // Check array changes
    const arrayFields = [
        delta.constraints_add, delta.constraints_remove,
        delta.decisions_add, delta.decisions_remove,
        delta.facts_add, delta.facts_remove,
        delta.open_questions_add, delta.open_questions_remove,
        delta.preferences_add, delta.preferences_remove,
        delta.entities_add, delta.entities_remove,
        delta.files_touched_add, delta.files_touched_remove,
    ];

    for (const arr of arrayFields) {
        if (arr && arr.length > 0) {
            return true;
        }
    }

    return false;
}

// =============================================================================
// Types
// =============================================================================
export type ToolResponse = GetPromptPreambleResponse | CommitNodeUpdateResponse | CommitSkippedResponse | StructuredError;

export type WSEventHandler = (event: WSEvent) => void;

export interface WSEvent {
    type: 'node_committed' | 'commit_rejected' | 'commit_failed';
    node_id: string;
    parent_id?: string;
    branch: string;
    title?: string;
    rev?: number;
    error_code?: string;
    snapshot?: {
        title: string;
        summary: string;
        beliefs: string[];
        assumptions: string[];
        uncertainties: string[];
        confidence: number;
        next_actions: string[];
    };
    [key: string]: unknown;
}

// =============================================================================
// ToolHandlers class
// =============================================================================
export class ToolHandlers {
    private storage: StateStorage;
    private wsHandler?: WSEventHandler;

    constructor(storage: StateStorage, wsHandler?: WSEventHandler) {
        this.storage = storage;
        this.wsHandler = wsHandler;
    }

    setWSHandler(handler: WSEventHandler): void {
        this.wsHandler = handler;
    }

    // -------------------------------------------------------------------------
    // get_prompt_preamble
    // -------------------------------------------------------------------------
    async getPromptPreamble(args: unknown): Promise<ToolResponse> {
        try {
            const parsed = GetPromptPreambleRequestSchema.parse(args);
            const branch = parsed.branch || 'main';

            // 1. Read HEAD
            const headNodeId = await this.storage.readHEAD(branch);

            // 2. Read node metadata (for rev)
            const node = await this.storage.readNode(headNodeId);
            if (!node) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Node ${headNodeId} not found`,
                    false,
                    { node_id: headNodeId },
                    'The HEAD node does not exist. Repository may be corrupted.'
                );
            }

            // 3. Read preamble (or generate from state)
            let preamble = await this.storage.readPreamble(headNodeId);
            
            if (!preamble) {
                // Try to generate from state
                const state = await this.storage.readState(headNodeId);
                if (state) {
                    preamble = renderPreamble(state);
                } else {
                    preamble = renderFallbackPreamble(headNodeId);
                }
            }

            return {
                ok: true,
                head_node_id: headNodeId,
                prompt_preamble_text: preamble,
                branch_rev: node.rev,
            };
        } catch (err) {
            return this.handleError(err, 'get_prompt_preamble');
        }
    }

    // -------------------------------------------------------------------------
    // commit_node_update
    // -------------------------------------------------------------------------
    async commitNodeUpdate(args: unknown): Promise<ToolResponse> {
        let release: (() => Promise<void>) | null = null;
        
        try {
            // 1. Parse and validate request
            const parsed = CommitNodeUpdateRequestSchema.parse(args);
            const branch = parsed.branch || 'main';
            const turnId = parsed.turn_id;
            const expectedParentId = parsed.expected_parent_id;

            // 2. Validate delta packet
            const delta = DeltaPacketSchema.parse(parsed.delta_packet);

            // 3. Idempotency check: already committed this turn?
            const existingNodeId = await this.storage.isCommitted(turnId);
            if (existingNodeId) {
                const response: CommitSkippedResponse = {
                    ok: true,
                    skipped: true,
                    reason: 'duplicate_turn',
                    node_id: existingNodeId,
                    turn_id: turnId,
                };
                return response;
            }

            // 4. No-op check: any real changes?
            if (!hasRealChanges(delta)) {
                const response: CommitSkippedResponse = {
                    ok: true,
                    skipped: true,
                    reason: 'no_changes',
                    turn_id: turnId,
                };
                return response;
            }

            // 5. Acquire HEAD lock
            try {
                release = await this.storage.acquireLock('head');
            } catch (lockErr) {
                return createError(
                    ERROR_CODES.HEAD_LOCK_FAILED,
                    'Could not acquire HEAD lock',
                    true,
                    { error: String(lockErr) },
                    'Another operation is in progress. Retry in a moment.'
                );
            }

            // 6. Read current HEAD
            const currentHead = await this.storage.readHEAD(branch);

            // 7. Check for conflict (expected_parent_id is now required)
            if (currentHead !== expectedParentId) {
                // Emit rejection event
                this.emitWSEvent({
                    type: 'commit_rejected',
                    node_id: '',
                    branch,
                    error_code: ERROR_CODES.CONFLICT,
                    expected_parent: expectedParentId,
                    actual_head: currentHead,
                });

                return createError(
                    ERROR_CODES.CONFLICT,
                    'HEAD changed since READ',
                    true,
                    {
                        expected_parent_id: expectedParentId,
                        actual_head: currentHead,
                    },
                    'Call get_prompt_preamble() again, then retry with SAME turn_id and updated expected_parent_id.'
                );
            }

            // 8. Load parent state and node
            const parentState = await this.storage.readState(currentHead);
            if (!parentState) {
                return createError(
                    ERROR_CODES.STATE_NOT_FOUND,
                    `State for parent node ${currentHead} not found`,
                    false,
                    { parent_id: currentHead },
                    'Parent state is missing. Repository may be corrupted.'
                );
            }

            const parentNode = await this.storage.readNode(currentHead);
            if (!parentNode) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Parent node ${currentHead} not found`,
                    false,
                    { parent_id: currentHead },
                    'Parent node metadata is missing. Repository may be corrupted.'
                );
            }

            // 9. Generate new node ID
            const newNodeId = this.storage.generateNodeId();

            // 10. Fold state
            const newState = foldState(parentState, delta, newNodeId);

            // 11. Create snapshot
            const snapshot = createSnapshot(newNodeId, delta);

            // 12. Create node metadata
            const newNode: NodeMetadata = {
                node_id: newNodeId,
                parent_node_id: currentHead,
                branch,
                rev: parentNode.rev + 1,
                created_at: new Date().toISOString(),
            };

            // 13. Render preamble
            const preamble = renderPreamble(newState);

            // 14. Persist all (atomic per file)
            await this.storage.writeState(newNodeId, newState);
            await this.storage.writeSnapshot(newNodeId, snapshot);
            await this.storage.writeNode(newNodeId, newNode);
            await this.storage.writePreamble(newNodeId, preamble);

            // 15. Update HEAD
            await this.storage.writeHEAD(branch, newNodeId);

            // 16. Mark turn as committed (idempotency - persist before ACK)
            await this.storage.markCommitted(turnId, newNodeId);

            // 17. Audit log
            await this.storage.appendAuditLog({
                action: 'commit_node_update',
                turn_id: turnId,
                node_id: newNodeId,
                parent_id: currentHead,
                branch,
                rev: newNode.rev,
                title: delta.title,
            });

            // 18. Emit success event (include snapshot for real-time UI update)
            this.emitWSEvent({
                type: 'node_committed',
                node_id: newNodeId,
                parent_id: currentHead,
                branch,
                title: delta.title,
                rev: newNode.rev,
                turn_id: turnId,
                snapshot: {
                    title: snapshot.title,
                    summary: snapshot.summary,
                    beliefs: snapshot.beliefs,
                    assumptions: snapshot.assumptions,
                    uncertainties: snapshot.uncertainties,
                    confidence: snapshot.confidence,
                    next_actions: snapshot.next_actions,
                },
            });

            return {
                ok: true,
                node_id: newNodeId,
                parent_id: currentHead,
                branch_rev: newNode.rev,
            };

        } catch (err) {
            return this.handleError(err, 'commit_node_update');
        } finally {
            // Always release lock
            if (release) {
                await release();
            }
        }
    }

    // -------------------------------------------------------------------------
    // V2: apply_user_patch
    // -------------------------------------------------------------------------
    async applyUserPatch(args: unknown): Promise<ApplyUserPatchResponse | StructuredError> {
        let release: (() => Promise<void>) | null = null;
        
        try {
            // 1. Parse and validate request
            const parsed = ApplyUserPatchRequestSchema.parse(args);
            const { target_node_id, patch } = parsed;
            
            // 2. Validate target node exists
            const targetNode = await this.storage.readNode(target_node_id);
            if (!targetNode) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Target node ${target_node_id} not found`,
                    false
                );
            }
            
            // 3. Load current state (try V2 first, then V1)
            let stateV2 = await this.storage.readStateV2(target_node_id);
            if (!stateV2) {
                // Convert from V1 if exists
                const stateV1 = await this.storage.readState(target_node_id);
                if (stateV1) {
                    stateV2 = this.convertV1ToV2State(stateV1);
                } else {
                    return createError(
                        ERROR_CODES.STATE_NOT_FOUND,
                        `State for node ${target_node_id} not found`,
                        false
                    );
                }
            }
            
            // 4. Load UI debug state (for assumptions)
            let uiDebug = await this.storage.readUIDebugState(target_node_id);
            if (!uiDebug) {
                uiDebug = {
                    node_id: target_node_id,
                    assumptions_candidates: [],
                    verbose_notes: [],
                    confidence: 0.5,
                };
            }
            
            // 5. Acquire lock
            try {
                release = await this.storage.acquireLock('head');
            } catch (lockErr) {
                return createError(
                    ERROR_CODES.HEAD_LOCK_FAILED,
                    'Could not acquire HEAD lock',
                    true
                );
            }
            
            // 6. Apply patch to create new state
            const now = new Date().toISOString();
            const newNodeId = this.storage.generateNodeId();
            const correctedFields: string[] = [];
            
            // Clone state
            const newState: RuntimeStateV2 = {
                ...stateV2,
                node_id: newNodeId,
                updated_at: now,
                truths: [...stateV2.truths],
                constraints: [...stateV2.constraints],
                blockers: [...stateV2.blockers],
                investigations: [...stateV2.investigations],
                implementation_map: [...stateV2.implementation_map],
                pointers: {
                    files: [...stateV2.pointers.files],
                    nodes: [...stateV2.pointers.nodes],
                    urls: [...stateV2.pointers.urls],
                },
            };
            
            // Apply intent update
            if (patch.intent_update !== undefined) {
                newState.intent = patch.intent_update;
                correctedFields.push('intent');
            }
            
            // Apply truths_add
            if (patch.truths_add && patch.truths_add.length > 0) {
                for (const truth of patch.truths_add) {
                    // Remove existing with same key
                    newState.truths = newState.truths.filter(t => t.key !== truth.key);
                    newState.truths.push(truth);
                }
                correctedFields.push('truths');
            }
            
            // Apply truths_remove
            if (patch.truths_remove && patch.truths_remove.length > 0) {
                newState.truths = newState.truths.filter(
                    t => !patch.truths_remove!.includes(t.key)
                );
                correctedFields.push('truths');
            }
            
            // Apply constraints_add
            if (patch.constraints_add && patch.constraints_add.length > 0) {
                for (const constraint of patch.constraints_add) {
                    newState.constraints = newState.constraints.filter(c => c.key !== constraint.key);
                    newState.constraints.push(constraint);
                }
                correctedFields.push('constraints');
            }
            
            // Apply constraints_remove
            if (patch.constraints_remove && patch.constraints_remove.length > 0) {
                newState.constraints = newState.constraints.filter(
                    c => !patch.constraints_remove!.includes(c.key)
                );
                correctedFields.push('constraints');
            }
            
            // Apply blockers_add
            if (patch.blockers_add && patch.blockers_add.length > 0) {
                newState.blockers.push(...patch.blockers_add);
                correctedFields.push('blockers');
            }
            
            // Apply blockers_resolve
            if (patch.blockers_resolve && patch.blockers_resolve.length > 0) {
                for (const resolution of patch.blockers_resolve) {
                    const blocker = newState.blockers.find(b => b.id === resolution.id);
                    if (blocker) {
                        blocker.status = 'resolved';
                        blocker.resolution = resolution.resolution;
                        blocker.resolved_at = now;
                    }
                }
                correctedFields.push('blockers');
            }
            
            // Apply investigations_add
            if (patch.investigations_add && patch.investigations_add.length > 0) {
                newState.investigations.push(...patch.investigations_add);
                correctedFields.push('investigations');
            }
            
            // Apply investigations_close
            if (patch.investigations_close && patch.investigations_close.length > 0) {
                for (const id of patch.investigations_close) {
                    const inv = newState.investigations.find(i => i.id === id);
                    if (inv) {
                        inv.status = 'closed';
                    }
                }
                correctedFields.push('investigations');
            }
            
            // Process assumptions_decisions (THE KEY PART)
            const newUIDebug: UIDebugState = {
                ...uiDebug,
                node_id: newNodeId,
                assumptions_candidates: [...uiDebug.assumptions_candidates],
            };
            
            if (patch.assumptions_decisions && patch.assumptions_decisions.length > 0) {
                for (const decision of patch.assumptions_decisions) {
                    const assumption = newUIDebug.assumptions_candidates.find(a => a.id === decision.id);
                    if (!assumption) continue;
                    
                    if (decision.decision === 'true') {
                        // Promote to truths or constraints
                        const value = decision.promoted_value || assumption.statement;
                        const promoteTarget = decision.promote_to || 'truth';
                        
                        if (promoteTarget === 'truth') {
                            const newTruth: Truth = {
                                key: `promoted.${assumption.id}`,
                                value,
                                domain: 'general',
                                source: 'user',
                                confirmed_at: now,
                            };
                            newState.truths.push(newTruth);
                        } else {
                            const newConstraint: Constraint = {
                                key: `promoted.${assumption.id}`,
                                value,
                                type: 'user',
                                source: 'user',
                            };
                            newState.constraints.push(newConstraint);
                        }
                        
                        // Mark as confirmed
                        assumption.status = 'confirmed';
                        correctedFields.push('assumptions');
                        
                    } else if (decision.decision === 'false') {
                        // Add negative guard constraint + remove from candidates
                        const negativeGuard: Constraint = {
                            key: `avoid.${assumption.id}`,
                            value: `Do not assume: ${assumption.statement}`,
                            type: 'user',
                            source: 'user',
                        };
                        newState.constraints.push(negativeGuard);
                        
                        // Mark as rejected
                        assumption.status = 'rejected';
                        correctedFields.push('assumptions');
                        correctedFields.push('constraints');
                    }
                    // 'pass' does nothing
                }
                
                // Remove confirmed/rejected from candidates
                newUIDebug.assumptions_candidates = newUIDebug.assumptions_candidates.filter(
                    a => a.status === 'pending'
                );
            }
            
            // Apply pointers changes
            if (patch.pointers_add) {
                if (patch.pointers_add.files) {
                    newState.pointers.files.push(...patch.pointers_add.files);
                }
                if (patch.pointers_add.nodes) {
                    newState.pointers.nodes.push(...patch.pointers_add.nodes);
                }
                if (patch.pointers_add.urls) {
                    newState.pointers.urls.push(...patch.pointers_add.urls);
                }
                correctedFields.push('pointers');
            }
            
            if (patch.pointers_remove) {
                if (patch.pointers_remove.files) {
                    newState.pointers.files = newState.pointers.files.filter(
                        f => !patch.pointers_remove!.files!.includes(f)
                    );
                }
                if (patch.pointers_remove.nodes) {
                    newState.pointers.nodes = newState.pointers.nodes.filter(
                        n => !patch.pointers_remove!.nodes!.includes(n)
                    );
                }
                if (patch.pointers_remove.urls) {
                    newState.pointers.urls = newState.pointers.urls.filter(
                        u => !patch.pointers_remove!.urls!.includes(u)
                    );
                }
                correctedFields.push('pointers');
            }
            
            // 7. Check for auto-branching
            const children = await this.storage.getChildrenOf(target_node_id);
            let branch = await this.storage.getCurrentBranch();
            let autoBranched = false;
            
            if (children.length > 0) {
                // Parent already has children, create new branch
                const newBranchName = `patch-${newNodeId.slice(5, 12)}`;
                await this.storage.createBranch(newBranchName, newNodeId);
                await this.storage.setCurrentBranch(newBranchName);
                branch = newBranchName;
                autoBranched = true;
            }
            
            // 8. Create node metadata
            const newNode: NodeMetadataV2 = {
                node_id: newNodeId,
                parent_node_id: target_node_id,
                type: 'user_correction',
                rev: (targetNode.rev || 0) + 1,
                created_at: now,
                created_on_branch: branch,
                corrected_fields: [...new Set(correctedFields)],
            };
            
            // 9. Persist all
            await this.storage.writeStateV2(newNodeId, newState);
            await this.storage.writeUIDebugState(newNodeId, newUIDebug);
            // Also write V1 format for compatibility
            await this.storage.writeNode(newNodeId, {
                node_id: newNodeId,
                parent_node_id: target_node_id,
                branch,
                rev: newNode.rev,
                created_at: now,
            });
            
            // Update branch HEAD
            await this.storage.updateBranchHead(branch, newNodeId);
            
            // 10. Audit log
            await this.storage.appendAuditLog({
                action: 'apply_user_patch',
                node_id: newNodeId,
                parent_id: target_node_id,
                branch,
                corrected_fields: newNode.corrected_fields,
                auto_branched: autoBranched,
            });
            
            // 11. Emit event
            this.emitWSEvent({
                type: 'node_committed',
                node_id: newNodeId,
                parent_id: target_node_id,
                branch,
                title: `User correction: ${correctedFields.join(', ')}`,
                rev: newNode.rev,
            });
            
            return {
                ok: true,
                node_id: newNodeId,
                parent_id: target_node_id,
                type: 'user_correction',
                branch,
                auto_branched: autoBranched,
            };
            
        } catch (err) {
            return this.handleError(err, 'apply_user_patch');
        } finally {
            if (release) {
                await release();
            }
        }
    }
    
    /**
     * Convert V1 PromptState to V2 RuntimeState
     */
    private convertV1ToV2State(v1: { 
        node_id: string;
        goal?: string | null;
        constraints: string[];
        decisions: string[];
        facts: string[];
        open_questions: string[];
        preferences?: string[];
        entities?: string[];
        files_touched: string[];
        created_at: string;
        updated_at: string;
    }): RuntimeStateV2 {
        const now = new Date().toISOString();
        
        // Convert facts to truths
        const truths: Truth[] = v1.facts.map((fact, i) => ({
            key: `fact.${i}`,
            value: fact,
            domain: 'general' as const,
            source: 'model' as const,
        }));
        
        // Add decisions as truths
        v1.decisions.forEach((decision, i) => {
            truths.push({
                key: `decision.${i}`,
                value: decision,
                domain: 'architecture' as const,
                source: 'model' as const,
            });
        });
        
        // Convert constraints
        const constraints: Constraint[] = v1.constraints.map((c, i) => ({
            key: `constraint.${i}`,
            value: c,
            type: 'user' as const,
            source: 'model' as const,
        }));
        
        return {
            node_id: v1.node_id,
            schema_version: 2,
            intent: v1.goal || null,
            truths,
            constraints,
            blockers: [],
            investigations: v1.open_questions.map((q, i) => ({
                id: `inv.${i}`,
                question: q,
                priority: 'medium' as const,
                status: 'open' as const,
            })),
            implementation_map: [],
            pointers: {
                files: v1.files_touched,
                nodes: [],
                urls: [],
            },
            created_at: v1.created_at,
            updated_at: now,
        };
    }
    
    // -------------------------------------------------------------------------
    // V2: checkout_node
    // -------------------------------------------------------------------------
    async checkoutNode(args: unknown): Promise<CheckoutNodeResponse | StructuredError> {
        try {
            // 1. Parse and validate request
            const parsed = CheckoutNodeRequestSchema.parse(args);
            const { target_node_id, mode, branch_name } = parsed;
            
            // 2. Validate target node exists
            const targetNode = await this.storage.readNode(target_node_id);
            if (!targetNode) {
                return createError(
                    ERROR_CODES.NODE_NOT_FOUND,
                    `Target node ${target_node_id} not found`,
                    false
                );
            }
            
            // 3. Execute based on mode
            let resultBranch: string | undefined;
            let detached = false;
            
            switch (mode) {
                case 'detached':
                    await this.storage.setDetachedHead(target_node_id);
                    detached = true;
                    break;
                    
                case 'new_branch':
                    const newBranchName = branch_name || `branch-${target_node_id.slice(5, 12)}`;
                    await this.storage.createBranch(newBranchName, target_node_id);
                    await this.storage.setCurrentBranch(newBranchName);
                    resultBranch = newBranchName;
                    break;
                    
                case 'move_branch':
                    const currentBranch = await this.storage.getCurrentBranch();
                    await this.storage.updateBranchHead(currentBranch, target_node_id);
                    resultBranch = currentBranch;
                    break;
            }
            
            // 4. Log event
            await this.storage.appendEventLog({
                type: 'checkout',
                mode,
                to_node: target_node_id,
                branch: resultBranch,
                ts: new Date().toISOString(),
            });
            
            // 5. Emit event
            this.emitWSEvent({
                type: 'node_committed', // Reuse for now
                node_id: target_node_id,
                branch: resultBranch || 'detached',
                title: `Checkout: ${mode}`,
            });
            
            return {
                ok: true,
                mode,
                target_node_id,
                branch: resultBranch,
                detached,
            };
            
        } catch (err) {
            return this.handleError(err, 'checkout_node');
        }
    }

    // -------------------------------------------------------------------------
    // healthcheck
    // -------------------------------------------------------------------------
    async healthcheck(): Promise<{ ok: boolean; [key: string]: unknown }> {
        const start = Date.now();

        try {
            // Test HEAD read
            await this.storage.readHEAD('main');
        } catch {
            // Ignore for latency test
        }

        const latency = Date.now() - start;

        return {
            ok: true,
            latency_ms: latency,
            version: '2.0.0-state-folding',
        };
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------
    private emitWSEvent(event: WSEvent): void {
        if (this.wsHandler) {
            try {
                this.wsHandler(event);
            } catch (err) {
                console.error('[ToolHandlers] WS emit error:', err);
            }
        }
    }

    private formatZodError(err: ZodError): Record<string, unknown> {
        const issues = err.issues.map(issue => ({
            path: issue.path.join('.'),
            message: issue.message,
        }));
        return { issues };
    }

    private handleError(err: unknown, tool: string): StructuredError {
        console.error(`[${tool}] Error:`, err);

        if (err instanceof ZodError) {
            return createError(
                ERROR_CODES.INVALID_SCHEMA,
                'Request validation failed',
                true,
                this.formatZodError(err),
                'Fix the request fields according to the schema and retry.'
            );
        }

        return createError(
            ERROR_CODES.INTERNAL_ERROR,
            String(err),
            false
        );
    }
}
