import { useEffect, useRef, useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';

const WS_BASE = 'ws://localhost:9876';
const RECONNECT_DELAY = 3000;

/**
 * WebSocket events from Tree Brain server
 */
interface TreeEvent {
    type: 'tree_sync' | 'node_committed' | 'commit_rejected' | 'commit_failed' |
    'node_created' | 'node_deleted' | 'branch_switched' | 'projects_list';
    // tree_sync data
    nodes?: Array<{
        node_id: string;
        parent_node_id: string | null;
        branch: string;
        rev: number;
        created_at: string;
        snapshot?: any;
        state_v3?: any;
    }>;
    branches?: Array<{ name: string; head: string }>;
    head?: string;
    // node_committed data
    node_id?: string;
    parent_id?: string;
    title?: string;
    branch?: string;
    rev?: number;
    error_code?: string;
    message?: string; // legacy
    // snapshot (title + summary + model observations, no confidence)
    snapshot?: {
        title: string;
        summary: string;
        beliefs?: string[];
        assumptions?: string[];
        uncertainties?: string[];
    };
    // V3 state for context display (truths, constraints, pointers, etc.)
    state_v3?: {
        intent: string | null;
        truths: Record<string, { key: string; value: string; domain?: string; source: string }>;
        constraints: Record<string, { key: string; value: string; type: string; source: string }>;
        blockers: Record<string, any>;
        investigations: Record<string, any>;
        implementation_map: Record<string, any>;
        pointers: Record<string, { type: string; path: string; context?: string; created_at: string }>;
    };
    // projects_list data
    projects?: Array<{ name: string; path: string; hasTree: boolean }>;
}

/**
 * Hook to sync tree state with MCP server via WebSocket
 * Supports dynamic project switching without reconnecting
 */
export function useTreeSync() {
    const wsRef = useRef<WebSocket | null>(null);
    const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Get store actions
    const projectRoot = useAppStore((state) => state.projectRoot);
    const addNodeFromEvent = useAppStore((state) => state.addNodeFromEvent);
    const addCommittedNode = useAppStore((state) => state.addCommittedNode);
    const loadTreeFromSync = useAppStore((state) => state.loadTreeFromSync);
    const setAvailableProjects = useAppStore((state) => state.setAvailableProjects);

    const connect = useCallback(() => {
        try {
            // Connect with initial project_root
            const wsUrl = `${WS_BASE}?project_root=${encodeURIComponent(projectRoot)}`;
            const ws = new WebSocket(wsUrl);
            wsRef.current = ws;

            ws.onopen = () => {
                console.log('[TreeSync] Connected to Tree Brain server');
                // Request project list
                ws.send(JSON.stringify({ type: 'list_projects' }));
            };

            ws.onmessage = (event) => {
                try {
                    const data: TreeEvent = JSON.parse(event.data);
                    console.log('[TreeSync] Received:', data.type);

                    switch (data.type) {
                        case 'tree_sync':
                            if (data.nodes && data.branches && data.head) {
                                loadTreeFromSync(data.nodes, data.branches, data.head);
                            }
                            break;

                        case 'node_committed':
                            if (data.node_id && data.parent_id && data.branch) {
                                addCommittedNode(
                                    data.node_id,
                                    data.parent_id,
                                    data.title || 'Untitled',
                                    data.branch,
                                    data.rev || 1,
                                    { ...data.snapshot, state_v3: data.state_v3 }
                                );
                            }
                            break;

                        case 'commit_rejected':
                            console.warn('[TreeSync] Commit rejected:', data.error_code);
                            break;

                        case 'commit_failed':
                            console.error('[TreeSync] Commit failed:', data.error_code);
                            break;

                        case 'projects_list':
                            if (data.projects) {
                                setAvailableProjects(data.projects);
                            }
                            break;

                        // Legacy events
                        case 'node_created':
                            if (data.node_id && data.message && data.branch) {
                                addNodeFromEvent(
                                    data.node_id,
                                    data.parent_id || null,
                                    data.message,
                                    data.branch
                                );
                            }
                            break;
                    }
                } catch (err) {
                    console.error('[TreeSync] Failed to parse message:', err);
                }
            };

            ws.onclose = () => {
                console.log('[TreeSync] Disconnected, reconnecting...');
                wsRef.current = null;
                scheduleReconnect();
            };

            ws.onerror = (err) => {
                console.error('[TreeSync] WebSocket error:', err);
                ws.close();
            };
        } catch (err) {
            console.error('[TreeSync] Failed to connect:', err);
            scheduleReconnect();
        }
    }, [projectRoot]);

    const scheduleReconnect = () => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
        }
        reconnectTimeoutRef.current = setTimeout(connect, RECONNECT_DELAY);
    };

    /**
     * Switch to a different project without full reconnect
     * Sends switch_project message → server responds with new tree_sync
     */
    const switchProject = useCallback((newProjectRoot: string) => {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'switch_project',
                project_root: newProjectRoot,
            }));
            // Also request updated project list (hasTree may change)
            ws.send(JSON.stringify({ type: 'list_projects' }));
        }
    }, []);

    // Connect on mount
    useEffect(() => {
        connect();

        return () => {
            if (wsRef.current) {
                wsRef.current.close();
            }
            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current);
            }
        };
    }, [connect]);

    return {
        isConnected: wsRef.current?.readyState === WebSocket.OPEN,
        switchProject,
    };
}
