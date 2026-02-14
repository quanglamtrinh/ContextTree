# Objective
Goal: Build AI Conversation Branching Tool with state folding architecture

# Decisions
- Compile TypeScript to JavaScript for MCP server
- Use file-based storage instead of SQLite

# Known Facts
- MCP server compiled to CommonJS
- Port 9876 used for WebSocket
- State stored in .tree/ directory
