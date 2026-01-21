import React from 'react';
import { useAppStore } from '@/stores/appStore';
import {
    Pin,
    FileText,
    Zap,
    Download,
    RefreshCw,
    CheckCircle,
    AlertCircle,
    BookOpen,
} from 'lucide-react';

export function ContextLens() {
    const {
        promptPack,
        loadPromptPack,
        projectRoot,
        isLoading,
        currentBranch,
        headCommit,
    } = useAppStore();

    const handleExport = async (format: string) => {
        try {
            // Check if in Tauri environment (Tauri 2.x uses __TAURI_INTERNALS__)
            if (typeof window === 'undefined' || !('__TAURI__' in window || '__TAURI_INTERNALS__' in window)) {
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

            <div className="lens-section">
                <div className="section-header">
                    <Pin size={16} />
                    <span>Active Modules ({modules.length})</span>
                </div>
                <div className="modules-list">
                    {modules.length === 0 ? (
                        <div className="empty-modules">
                            <FileText size={24} className="text-muted" />
                            <p>No modules active</p>
                        </div>
                    ) : (
                        modules.map((m, idx) => (
                            <div key={idx} className="module-item">
                                <div className="module-type">{m.module_type.toUpperCase()}</div>
                                <div className="module-name">{m.name}</div>
                            </div>
                        ))
                    )}
                </div>
            </div>

            <div className="lens-section token-section">
                <div className="section-header">
                    <BookOpen size={16} />
                    <span>Token Estimate</span>
                </div>
                <div className="token-display">
                    <span className="token-count">~{tokenEstimate.toLocaleString()}</span>
                    <span className="token-label">tokens</span>
                </div>
                <div className="token-bar">
                    <div
                        className="token-fill"
                        style={{ width: `${Math.min((tokenEstimate / 8000) * 100, 100)}%` }}
                    />
                </div>
            </div>

            <div className="lens-section export-section">
                <div className="section-header">
                    <Download size={16} />
                    <span>Export</span>
                </div>
                <div className="export-buttons">
                    <button onClick={() => handleExport('md')} className="export-btn">
                        Markdown
                    </button>
                    <button onClick={() => handleExport('cursorrules')} className="export-btn">
                        .cursorrules
                    </button>
                    <button onClick={() => handleExport('json')} className="export-btn">
                        JSON
                    </button>
                </div>
            </div>
        </div>
    );
}
