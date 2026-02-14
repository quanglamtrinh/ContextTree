import React, { useState, useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { X, Save, Tag, FileText, Plus, Trash2 } from 'lucide-react';
import { CommitNode } from '@/types';

interface EditContextModalProps {
    node: CommitNode & { parent_id?: string; branch?: string };
    onClose: () => void;
}

export function EditContextModal({ node, onClose }: EditContextModalProps) {
    const { projectRoot, loadCommits } = useAppStore();

    const [contextSummary, setContextSummary] = useState(node.context_summary || '');
    const [tags, setTags] = useState<string[]>(node.tags || []);
    const [newTag, setNewTag] = useState('');
    const [saving, setSaving] = useState(false);

    const isTauri = typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window);

    const handleAddTag = () => {
        const trimmed = newTag.trim().toLowerCase();
        if (trimmed && !tags.includes(trimmed)) {
            setTags([...tags, trimmed]);
            setNewTag('');
        }
    };

    const handleRemoveTag = (tagToRemove: string) => {
        setTags(tags.filter(t => t !== tagToRemove));
    };

    const handleSave = async () => {
        if (!isTauri) {
            alert('Save only works in Tauri app.\nRun: npm run tauri dev');
            return;
        }

        try {
            setSaving(true);
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('ctx_update_context', {
                projectRoot,
                nodeId: node.id,
                contextSummary: contextSummary || null,
                tags,
            });
            await loadCommits();
            onClose();
        } catch (e) {
            console.error('Save failed:', e);
            alert('Failed to save: ' + String(e));
        } finally {
            setSaving(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && newTag.trim()) {
            e.preventDefault();
            handleAddTag();
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3>Edit Node Context</h3>
                    <button className="modal-close" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body">
                    {/* Node Info */}
                    <div className="modal-section">
                        <div className="node-info-compact">
                            <span className="node-id-badge">{node.id.slice(0, 8)}</span>
                            <span className="node-message-compact">{node.message}</span>
                        </div>
                    </div>

                    {/* Context Summary */}
                    <div className="modal-section">
                        <label className="modal-label">
                            <FileText size={14} />
                            Context Summary
                        </label>
                        <textarea
                            className="modal-textarea"
                            value={contextSummary}
                            onChange={e => setContextSummary(e.target.value)}
                            placeholder="Summarize the key context from this node..."
                            rows={4}
                        />
                        <p className="modal-hint">
                            This summary will be used when building context for future prompts.
                        </p>
                    </div>

                    {/* Tags */}
                    <div className="modal-section">
                        <label className="modal-label">
                            <Tag size={14} />
                            Tags
                        </label>
                        <div className="tags-container">
                            {tags.map(tag => (
                                <span key={tag} className="tag-chip">
                                    {tag}
                                    <button
                                        className="tag-remove"
                                        onClick={() => handleRemoveTag(tag)}
                                    >
                                        <X size={12} />
                                    </button>
                                </span>
                            ))}
                        </div>
                        <div className="tag-input-row">
                            <input
                                type="text"
                                className="tag-input"
                                value={newTag}
                                onChange={e => setNewTag(e.target.value)}
                                onKeyDown={handleKeyDown}
                                placeholder="Add tag..."
                            />
                            <button
                                className="tag-add-btn"
                                onClick={handleAddTag}
                                disabled={!newTag.trim()}
                            >
                                <Plus size={14} />
                                Add
                            </button>
                        </div>
                    </div>
                </div>

                <div className="modal-footer">
                    <button className="modal-btn secondary" onClick={onClose}>
                        Cancel
                    </button>
                    <button
                        className="modal-btn primary"
                        onClick={handleSave}
                        disabled={saving}
                    >
                        <Save size={14} />
                        {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                </div>
            </div>
        </div>
    );
}
