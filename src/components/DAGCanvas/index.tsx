import React, { useCallback, useMemo } from 'react';
import {
    ReactFlow,
    Node,
    Edge,
    Background,
    Controls,
    MiniMap,
    useNodesState,
    useEdgesState,
    MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useAppStore } from '@/stores/appStore';
import { CommitNode as CommitNodeType } from '@/types';
import { GitCommit, GitBranch, Bookmark } from 'lucide-react';

// Custom commit node component
function CommitNodeComponent({ data }: { data: any }) {
    const { commit, isCurrent, branches } = data;

    return (
        <div className={`dag-node ${isCurrent ? 'current' : ''}`}>
            <div className="node-icon">
                <GitCommit size={16} />
            </div>
            <div className="node-content">
                <div className="node-hash">{commit.id.slice(0, 7)}</div>
                <div className="node-message">{commit.message?.slice(0, 30) || 'No message'}</div>
                {branches.length > 0 && (
                    <div className="node-branches">
                        {branches.map((b: string) => (
                            <span key={b} className="branch-tag">
                                <GitBranch size={10} /> {b}
                            </span>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

const nodeTypes = {
    commit: CommitNodeComponent,
};

export function DAGCanvas() {
    const { commits, branches, headCommit, selectedCommit, setSelectedCommit, checkout } = useAppStore();

    // Build nodes and edges from commits
    const { nodes: initialNodes, edges: initialEdges } = useMemo(() => {
        const nodes: Node[] = [];
        const edges: Edge[] = [];
        const commitMap = new Map<string, number>();

        // Create nodes - arrange vertically
        commits.forEach((commit, idx) => {
            const branchesAtCommit = branches
                .filter(b => b.commit_id === commit.id)
                .map(b => b.name);

            commitMap.set(commit.id, idx);

            nodes.push({
                id: commit.id,
                type: 'commit',
                position: { x: 200, y: idx * 100 },
                data: {
                    commit,
                    isCurrent: commit.id === headCommit,
                    branches: branchesAtCommit,
                },
            });
        });

        // Create edges based on parent-child relationships
        // For MVP, assume linear history (each commit has one parent = previous in array)
        for (let i = 1; i < commits.length; i++) {
            edges.push({
                id: `e-${commits[i].id}-${commits[i - 1].id}`,
                source: commits[i].id,
                target: commits[i - 1].id,
                markerEnd: { type: MarkerType.ArrowClosed },
                style: { stroke: '#6366f1', strokeWidth: 2 },
            });
        }

        return { nodes, edges };
    }, [commits, branches, headCommit]);

    const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
    const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

    const onNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
        setSelectedCommit(node.id);
    }, [setSelectedCommit]);

    const onNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
        checkout(node.id);
    }, [checkout]);

    return (
        <div className="dag-canvas">
            <div className="dag-header">
                <h2>Commit Graph</h2>
                <span className="commit-count">{commits.length} commits</span>
            </div>
            <div className="dag-container">
                <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onNodeClick={onNodeClick}
                    onNodeDoubleClick={onNodeDoubleClick}
                    nodeTypes={nodeTypes}
                    fitView
                    minZoom={0.1}
                    maxZoom={2}
                >
                    <Background />
                    <Controls />
                    <MiniMap
                        nodeColor={(n) => n.data?.isCurrent ? '#6366f1' : '#94a3b8'}
                        maskColor="rgba(0, 0, 0, 0.8)"
                    />
                </ReactFlow>
            </div>
        </div>
    );
}
