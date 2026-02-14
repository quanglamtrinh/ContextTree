import React, { useCallback, useMemo, useEffect } from 'react';
import {
    ReactFlow,
    ReactFlowInstance,
    Node,
    Edge,
    Background,
    Controls,
    MiniMap,
    useNodesState,
    useEdgesState,
    MarkerType,
    Position,
    Handle,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useAppStore } from '@/stores/appStore';
import { GitCommit, Star, GitBranch } from 'lucide-react';
import './DAGCanvas.css';
import { useRef } from 'react';

// Custom node for Root
function RootNode({ data }: { data: any }) {
    return (
        <div className="tree-node root-node">
            <Handle type="target" position={Position.Left} style={{ visibility: 'hidden' }} />
            <div className="node-header">
                <Star size={14} className="node-icon" />
                <span className="node-label">PROJECT ROOT</span>
            </div>
            <div className="node-message">
                {data.commit?.message?.slice(0, 50) || 'Start of conversation'}
            </div>
            <Handle type="source" position={Position.Right} />
        </div>
    );
}

// Custom node for regular message
function MessageNode({ data }: { data: any }) {
    const { commit, isCurrent, nodeNumber, branchName } = data;

    return (
        <div className={`tree-node message-node ${isCurrent ? 'current' : ''}`}>
            <Handle type="target" position={Position.Left} />
            <div className="node-header">
                <span className="node-number">#{nodeNumber}</span>
                {branchName && branchName !== 'main' && (
                    <span className="branch-badge" style={{ background: getBranchColor(branchName) }}>
                        <GitBranch size={10} />
                        {branchName.split('/').pop()}
                    </span>
                )}
                {commit?.is_checkpoint && (
                    <span className="checkpoint-badge" title="Summary checkpoint">
                        📍
                    </span>
                )}
                {isCurrent && <span className="current-badge">▶</span>}
            </div>
            <div className="node-message">
                {commit?.message?.slice(0, 50) || 'No message'}
                {commit?.message?.length > 50 && '...'}
            </div>
            <div className="node-footer">
                <GitCommit size={12} />
                <span className="node-hash">{commit?.id?.slice(0, 7)}</span>
                {commit?.tags?.length > 0 && (
                    <span className="node-tags-count" title={commit.tags.join(', ')}>
                        🏷️ {commit.tags.length}
                    </span>
                )}
            </div>
            <Handle type="source" position={Position.Right} />
        </div>
    );
}

// Branch color palette (Solarized)
const BRANCH_COLORS: Record<string, string> = {
    'main': '#268bd2',
    'feature/oauth': '#2aa198',
    'feature/mobile': '#b58900',
};

function getBranchColor(branchName: string): string {
    return BRANCH_COLORS[branchName] || '#6c71c4';
}

const nodeTypes = {
    root: RootNode,
    message: MessageNode,
};

// Layout configuration
const NODE_WIDTH = 200;
const NODE_HEIGHT = 100;
const NODE_GAP_X = 100; // Horizontal gap
const NODE_GAP_Y = 140; // Vertical gap for branches

// Build tree structure from flat commits
function buildTreeLayout(commits: any[], headCommit: string): { nodes: Node[], edges: Edge[] } {
    const nodes: Node[] = [];
    const edges: Edge[] = [];

    if (commits.length === 0) {
        nodes.push({
            id: 'placeholder',
            type: 'root',
            position: { x: 50, y: 200 },
            data: { commit: { message: 'Waiting for tree sync...' } },
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
        });
        return { nodes, edges };
    }

    // Build parent-child map
    const childrenMap = new Map<string | null, any[]>();
    const commitMap = new Map<string, any>();

    commits.forEach(c => {
        commitMap.set(c.id, c);
        const parentId = c.parent_id || null;
        if (!childrenMap.has(parentId)) {
            childrenMap.set(parentId, []);
        }
        childrenMap.get(parentId)!.push(c);
    });

    // Find root (no parent)
    const roots = childrenMap.get(null) || [];
    if (roots.length === 0) return { nodes, edges };

    // Track positions
    const positions = new Map<string, { x: number, y: number }>();
    let nodeCounter = 0;

    // BFS to assign positions
    function assignPositions(commitId: string, x: number, y: number, branchIdx: number): number {
        const commit = commitMap.get(commitId);
        if (!commit) return y;

        nodeCounter++;
        positions.set(commitId, { x, y });

        const children = childrenMap.get(commitId) || [];

        if (children.length === 0) {
            return y;
        }

        if (children.length === 1) {
            // Linear continuation
            return assignPositions(children[0].id, x + NODE_WIDTH + NODE_GAP_X, y, branchIdx);
        }

        // Multiple children = branching point
        let currentY = y;
        children.forEach((child, idx) => {
            const childY = idx === 0 ? y : currentY + NODE_GAP_Y;
            const maxY = assignPositions(child.id, x + NODE_WIDTH + NODE_GAP_X, childY, idx);
            currentY = Math.max(currentY, maxY);
            if (idx < children.length - 1) {
                currentY += NODE_GAP_Y / 2;
            }
        });

        return currentY;
    }

    // Start from root
    assignPositions(roots[0].id, 50, 200, 0);

    // Create nodes
    commits.forEach((commit, idx) => {
        const pos = positions.get(commit.id);
        if (!pos) return;

        const isRoot = commit.parent_id === null;
        const isCurrent = commit.id === headCommit;

        nodes.push({
            id: commit.id,
            type: isRoot ? 'root' : 'message',
            position: pos,
            data: {
                commit,
                isCurrent,
                nodeNumber: idx + 1,
                branchName: commit.branch,
            },
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
        });

        // Create edge to parent
        if (commit.parent_id) {
            const branchColor = getBranchColor(commit.branch);
            edges.push({
                id: `e-${commit.parent_id}-${commit.id}`,
                source: commit.parent_id,
                target: commit.id,
                type: 'smoothstep',
                style: {
                    stroke: branchColor,
                    strokeWidth: 2.5,
                },
                markerEnd: {
                    type: MarkerType.ArrowClosed,
                    color: branchColor,
                    width: 20,
                    height: 20,
                },
            });
        }
    });

    return { nodes, edges };
}

export function DAGCanvas() {
    const { commits, branches, headCommit, setSelectedCommit, checkout } = useAppStore();
    const flowRef = useRef<ReactFlowInstance<Node, Edge> | null>(null);

    const { nodes: initialNodes, edges: initialEdges } = useMemo(() => {
        return buildTreeLayout(commits, headCommit);
    }, [commits, headCommit]);

    const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
    const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

    useEffect(() => {
        setNodes(initialNodes);
        setEdges(initialEdges);
    }, [initialNodes, initialEdges, setNodes, setEdges]);

    useEffect(() => {
        const flow = flowRef.current;
        if (!flow || initialNodes.length === 0) return;

        requestAnimationFrame(() => {
            flow.fitView({
                padding: 0.35,
                duration: 350,
                minZoom: 0.2,
                maxZoom: 1.2,
            });
        });
    }, [initialNodes, initialEdges]);

    const onNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
        if (node.id !== 'placeholder') {
            setSelectedCommit(node.id);
        }
    }, [setSelectedCommit]);

    const onNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
        if (node.id !== 'placeholder') {
            checkout(node.id);
        }
    }, [checkout]);

    return (
        <div className="dag-canvas">
            <div className="dag-header">
                <h2>Conversation Tree</h2>
                <div className="dag-legend">
                    {branches.map(b => (
                        <span key={b.name} className="legend-item" style={{ color: getBranchColor(b.name) }}>
                            <GitBranch size={12} />
                            {b.name}
                        </span>
                    ))}
                </div>
                <span className="commit-count">{commits.length} nodes</span>
            </div>
            <div className="dag-container">
                <ReactFlow
                    onInit={(instance) => {
                        flowRef.current = instance;
                        instance.fitView({
                            padding: 0.35,
                            duration: 350,
                            minZoom: 0.2,
                            maxZoom: 1.2,
                        });
                    }}
                    nodes={nodes}
                    edges={edges}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onNodeClick={onNodeClick}
                    onNodeDoubleClick={onNodeDoubleClick}
                    nodeTypes={nodeTypes}
                    defaultEdgeOptions={{
                        type: 'smoothstep',
                        markerEnd: {
                            type: MarkerType.ArrowClosed,
                            width: 20,
                            height: 20,
                        },
                    }}
                    fitView
                    fitViewOptions={{ padding: 0.35, minZoom: 0.2, maxZoom: 1.2 }}
                    minZoom={0.2}
                    maxZoom={2}
                >
                    <Background color="#d3cbb7" gap={24} />
                    <Controls />
                    <MiniMap
                        nodeColor={(n) => getBranchColor((n.data as { branchName?: string } | undefined)?.branchName || 'main')}
                        maskColor="rgba(253, 246, 227, 0.9)"
                    />
                </ReactFlow>
            </div>
        </div>
    );
}
