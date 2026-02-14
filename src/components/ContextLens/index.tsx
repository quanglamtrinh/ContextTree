import { useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { EditContextModal } from '@/components/EditContextModal';
import {
    Pin,
    FileText,
    Zap,
    Download,
    RefreshCw,
    GitBranch,
    GitCommit,
    MessageSquare,
    ChevronRight,
    Edit3,
    Trash2,
    Brain,
    AlertCircle,
    HelpCircle,
    CheckSquare,
} from 'lucide-react';

// Branch color palette (same as DAGCanvas)
const BRANCH_COLORS: Record<string, string> = {
    'main': '#6366f1',
    'feature/oauth': '#10B981',
    'feature/mobile': '#F59E0B',
};

function getBranchColor(branchName: string): string {
    return BRANCH_COLORS[branchName] || '#8B5CF6';
}

export function ContextLens() {
    const {
        promptPack,
        loadPromptPack,
        projectRoot,
        isLoading,
        currentBranch,
        headCommit,
        selectedCommit,
        commits,
        loadCommits,
        createBranchFromNode,
        deleteNode,
    } = useAppStore();

    const [showBranchInput, setShowBranchInput] = useState(false);
    const [branchName, setBranchName] = useState('');
    const [actionLoading, setActionLoading] = useState(false);
    const [showEditModal, setShowEditModal] = useState(false);

    // Find the selected commit object
    const selectedNode = commits.find((c: any) => c.id === selectedCommit);

    // Check if running in Tauri
    const isTauri = typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window);

    const handleCreateBranch = async () => {
        if (!selectedNode || !branchName.trim()) return;

        try {
            setActionLoading(true);
            await createBranchFromNode(selectedNode.id, branchName.trim());
            setBranchName('');
            setShowBranchInput(false);
        } catch (e) {
            console.error('Create branch failed:', e);
            alert('Failed to create branch: ' + String(e));
        } finally {
            setActionLoading(false);
        }
    };

    const handleCheckout = async () => {
        if (!selectedNode) return;

        if (!isTauri) {
            alert('Checkout only works in Tauri app.\nRun: npm run tauri dev');
            return;
        }

        try {
            setActionLoading(true);
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('ctx_checkout', {
                projectRoot,
                target: selectedNode.id,
            });
            // Refresh data
            await loadCommits();
        } catch (e) {
            console.error('Checkout failed:', e);
            alert('Failed to checkout: ' + String(e));
        } finally {
            setActionLoading(false);
        }
    };

    const handleExport = async (format: string) => {
        try {
            if (!isTauri) {
                alert('Export only works in Tauri app.\nRun: npm run tauri dev');
                return;
            }
            const { invoke } = await import('@tauri-apps/api/core');
            const result = await invoke<string>('ctx_export', { projectRoot, format });
            await navigator.clipboard.writeText(result);
            alert(`Exported to clipboard as ${format}!`);
        } catch (e) {
            console.error('Export failed:', e);
            alert('Export failed: ' + String(e));
        }
    };

    const handleDelete = async () => {
        if (!selectedNode) return;

        // Don't allow deleting root node
        if (!selectedNode.parent_id) {
            console.log('Cannot delete root node');
            return;
        }

        try {
            setActionLoading(true);
            await deleteNode(selectedNode.id);
        } catch (e) {
            console.error('Delete failed:', e);
        } finally {
            setActionLoading(false);
        }
    };

    const modules = promptPack?.modules || [];
    const tokenEstimate = promptPack?.token_estimate || 0;

    return (
        <div className="context-lens">
            <div className="lens-header">
                <h2>Context Lens</h2>
                <button
                    onClick={() => loadPromptPack()}
                    className="refresh-btn"
                    disabled={isLoading}
                >
                    <RefreshCw size={16} className={isLoading ? 'spinning' : ''} />
                </button>
            </div>

            {/* Selected Node Section */}
            {selectedNode && (
                <div className="lens-section selected-node-section">
                    <div className="section-header">
                        <MessageSquare size={16} />
                        <span>Selected Node</span>
                    </div>
                    <div className="selected-node-card">
                        <div className="node-id-row">
                            <GitCommit size={14} />
                            <span className="node-id">{selectedNode.id?.slice(0, 8)}</span>
                            {selectedNode.id === headCommit && (
                                <span className="current-tag">CURRENT</span>
                            )}
                        </div>
                        <div className="node-message-full">
                            {selectedNode.message || 'No message'}
                        </div>
                        <div className="node-meta">
                            <div className="meta-item">
                                <GitBranch size={12} style={{ color: getBranchColor(selectedNode.branch || 'main') }} />
                                <span style={{ color: getBranchColor(selectedNode.branch || 'main') }}>
                                    {selectedNode.branch || 'main'}
                                </span>
                            </div>
                            {selectedNode.parent_id && (
                                <div className="meta-item">
                                    <ChevronRight size={12} />
                                    <span>Parent: {selectedNode.parent_id?.slice(0, 6)}</span>
                                </div>
                            )}
                        </div>

                        {/* Branch Input UI */}
                        {showBranchInput && (
                            <div className="branch-input-container">
                                <input
                                    type="text"
                                    placeholder="Enter branch name..."
                                    value={branchName}
                                    onChange={(e) => setBranchName(e.target.value)}
                                    className="branch-input"
                                    autoFocus
                                />
                                <div className="branch-input-actions">
                                    <button
                                        className="node-action-btn primary"
                                        onClick={handleCreateBranch}
                                        disabled={actionLoading || !branchName.trim()}
                                    >
                                        {actionLoading ? 'Creating...' : 'Create'}
                                    </button>
                                    <button
                                        className="node-action-btn"
                                        onClick={() => { setShowBranchInput(false); setBranchName(''); }}
                                    >
                                        Cancel
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Action Buttons */}
                        {!showBranchInput && (
                            <div className="node-actions">
                                <button
                                    className="node-action-btn primary"
                                    onClick={() => setShowBranchInput(true)}
                                    disabled={actionLoading}
                                >
                                    <GitBranch size={12} />
                                    Branch
                                </button>
                                <button
                                    className="node-action-btn"
                                    onClick={handleCheckout}
                                    disabled={actionLoading || selectedNode.id === headCommit}
                                >
                                    Checkout
                                </button>
                                <button
                                    className="node-action-btn"
                                    onClick={() => setShowEditModal(true)}
                                    disabled={actionLoading}
                                >
                                    <Edit3 size={12} />
                                    Edit
                                </button>
                                <button
                                    className="node-action-btn danger"
                                    onClick={handleDelete}
                                    disabled={actionLoading || !selectedNode.parent_id}
                                    title={!selectedNode.parent_id ? 'Cannot delete root' : 'Delete node and children'}
                                >
                                    <Trash2 size={12} />
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Context Knowledge Section - Delta Packet + V3 State */}
                    {(() => {
                        const snapshot = selectedNode.snapshot;
                        const stateV3 = snapshot?.state_v3;
                        const summary = snapshot?.summary;
                        const beliefs = snapshot?.beliefs || [];
                        const assumptions = snapshot?.assumptions || [];
                        const uncertainties = snapshot?.uncertainties || [];
                        const truths = stateV3?.truths || {};
                        const constraints = stateV3?.constraints || {};
                        const pointers = stateV3?.pointers || {};
                        const blockers = stateV3?.blockers || {};
                        const investigations = stateV3?.investigations || {};

                        // Split truths into facts and decisions
                        const facts = Object.values(truths).filter((t: any) => t.key?.startsWith('fact.'));
                        const decisions = Object.values(truths).filter((t: any) => t.key?.startsWith('decision.'));
                        const otherTruths = Object.values(truths).filter((t: any) => !t.key?.startsWith('fact.') && !t.key?.startsWith('decision.'));

                        const constraintsList = Object.values(constraints);
                        const pointersList = Object.values(pointers);
                        const openBlockers = Object.values(blockers).filter((b: any) => b.status === 'open');
                        const openInvestigations = Object.values(investigations).filter((i: any) => i.status === 'open');

                        const hasContent = !!summary || beliefs.length > 0 || assumptions.length > 0
                            || uncertainties.length > 0 || facts.length > 0 || decisions.length > 0
                            || otherTruths.length > 0 || constraintsList.length > 0 || pointersList.length > 0
                            || openBlockers.length > 0 || openInvestigations.length > 0;

                        if (!hasContent) return null;

                        return (
                            <div className="context-knowledge">
                                {!!summary && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <FileText size={12} />
                                            <span>Summary</span>
                                        </div>
                                        <p className="knowledge-text">{summary}</p>
                                    </div>
                                )}

                                {beliefs.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <Brain size={12} />
                                            <span>Beliefs</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {beliefs.map((b: string, i: number) => (
                                                <li key={i}>{b}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {assumptions.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <AlertCircle size={12} />
                                            <span>Assumptions</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {assumptions.map((a: string, i: number) => (
                                                <li key={i}>{a}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {uncertainties.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <HelpCircle size={12} />
                                            <span>Uncertainties</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {uncertainties.map((u: string, i: number) => (
                                                <li key={i}>{u}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {facts.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <CheckSquare size={12} />
                                            <span>Facts</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {facts.map((f: any, i: number) => (
                                                <li key={i}>{f.value}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {decisions.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <Zap size={12} />
                                            <span>Decisions</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {decisions.map((d: any, i: number) => (
                                                <li key={i}>{d.value}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {otherTruths.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <Brain size={12} />
                                            <span>Truths</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {otherTruths.map((t: any, i: number) => (
                                                <li key={i}>{t.value}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {constraintsList.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <AlertCircle size={12} />
                                            <span>Constraints</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {constraintsList.map((c: any, i: number) => (
                                                <li key={i}>{c.value}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {pointersList.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <Pin size={12} />
                                            <span>Files Touched</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {pointersList.map((p: any, i: number) => (
                                                <li key={i}>{p.path}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {openBlockers.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <AlertCircle size={12} />
                                            <span>Open Blockers</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {openBlockers.map((b: any, i: number) => (
                                                <li key={i}>{b.description}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {openInvestigations.length > 0 && (
                                    <div className="knowledge-item">
                                        <div className="knowledge-header">
                                            <HelpCircle size={12} />
                                            <span>Open Questions</span>
                                        </div>
                                        <ul className="knowledge-list">
                                            {openInvestigations.map((q: any, i: number) => (
                                                <li key={i}>{q.question}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        );
                    })()}
                </div>
            )}

            {/* Status Section */}
            <div className="lens-section">
                <div className="section-header">
                    <Zap size={16} />
                    <span>Status</span>
                </div>
                <div className="status-info">
                    <div className="status-row">
                        <span>Branch:</span>
                        <span className="value">{currentBranch}</span>
                    </div>
                    <div className="status-row">
                        <span>HEAD:</span>
                        <span className="value mono">{headCommit?.slice(0, 8) || '—'}</span>
                    </div>
                    <div className="status-row">
                        <span>Messages:</span>
                        <span className="value">{promptPack?.messages.length || 0}</span>
                    </div>
                </div>
            </div>

            {/* Modules Section */}
            <div className="lens-section">
                <div className="section-header">
                    <Pin size={16} />
                    <span>Active Modules ({modules.length})</span>
                </div>
                {modules.length === 0 ? (
                    <div className="empty-modules">
                        <FileText size={24} />
                        <span>No modules active</span>
                    </div>
                ) : (
                    <div className="modules-list">
                        {modules.map((mod: any, i: number) => (
                            <div key={i} className="module-item">
                                <span className="module-type">{mod.module_type?.toUpperCase() || 'MODULE'}</span>
                                <span className="module-name">{mod.name}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Token Estimate */}
            <div className="lens-section">
                <div className="section-header">
                    <Zap size={16} />
                    <span>Token Estimate</span>
                </div>
                <div className="token-display">
                    <span className="token-count">~{tokenEstimate.toLocaleString()}</span>
                    <span className="token-label">tokens</span>
                </div>
            </div>

            {/* Export Section */}
            <div className="lens-section">
                <div className="section-header">
                    <Download size={16} />
                    <span>Export</span>
                </div>
                <div className="export-buttons">
                    <button className="export-btn" onClick={() => handleExport('md')}>
                        Markdown
                    </button>
                    <button className="export-btn" onClick={() => handleExport('cursorrules')}>
                        .cursorrules
                    </button>
                    <button className="export-btn" onClick={() => handleExport('json')}>
                        JSON
                    </button>
                </div>
            </div>

            {/* Edit Context Modal */}
            {showEditModal && selectedNode && (
                <EditContextModal
                    node={selectedNode as any}
                    onClose={() => setShowEditModal(false)}
                />
            )}
        </div>
    );
}
