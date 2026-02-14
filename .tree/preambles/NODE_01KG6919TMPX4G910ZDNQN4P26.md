# Objective
Goal: Build AI Conversation Branching Tool with state folding architecture

# Decisions
- Checkout does not create nodes - only moves refs
- Compile TypeScript to JavaScript for MCP server
- Display snapshot data in ContextLens on node select
- False assumptions add negative guard constraints
- Include snapshot in node_committed WS event
- Keep same turn_id on CONFLICT retry
- Node does not contain branch field - branch is a ref
- Node title comes from snapshot.title field
- Server decides commit policy, not AI
- Use file-based storage instead of SQLite

# Known Facts
- addCommittedNode accepts and stores snapshot
- apply_user_patch and checkout_node tools registered in MCP server
- BranchStore in .tree/refs/branches.json
- ContextLens shows beliefs, assumptions, uncertainties, next_actions, confidence
- getAllNodes now joins with snapshot to get title
- getAllNodes returns full snapshot for each node
- MCP server compiled to CommonJS
- Migration script at mcp-server/scripts/migrate-to-v2.ts
- Port 9876 used for WebSocket
- Preamble compaction targets 800 tokens
- ReactFlow library used for tree visualization
- RuntimeStateV2 uses truths, constraints, blockers, investigations
- Server skips commit if no real changes (hasRealChanges)
- State stored in .tree/ directory