# Objective
Goal: Build AI Conversation Branching Tool with state folding architecture

# Decisions
- Compile TypeScript to JavaScript for MCP server
- Display snapshot data in ContextLens on node select
- Include snapshot in node_committed WS event
- Keep same turn_id on CONFLICT retry
- Node title comes from snapshot.title field
- Server decides commit policy, not AI
- Use file-based storage instead of SQLite
- Use hash(user_message) for stable turn_id
- Use Tauri + React + Vite for frontend desktop app

# Known Facts
- addCommittedNode accepts and stores snapshot
- ContextLens shows beliefs, assumptions, uncertainties, next_actions, confidence
- getAllNodes now joins with snapshot to get title
- getAllNodes returns full snapshot for each node
- MCP server compiled to CommonJS
- Port 9876 used for WebSocket
- ReactFlow library used for tree visualization
- Server skips commit if no real changes (hasRealChanges)
- State stored in .tree/ directory
- Tauri uses native WebView instead of bundling Chromium
- turn_id and expected_parent_id are REQUIRED fields
- turn_ids persisted to .tree/logs/turn_ids.jsonl
- WebSocket sends tree_sync on client connect
- Workflow test successful - node created via READ-ANSWER-WRITE pattern
- WSEvent interface includes snapshot field