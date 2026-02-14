# Context Git MCP Server

This folder contains the Model Context Protocol (MCP) server for Context Git.

## Overview

The MCP server allows LLM tools like Claude Desktop and Antigravity to connect directly to your Context Git project and access:

- **Resources**:
  - `context://current` - Full context pack with modules and conversation
  - `context://modules` - All active modules
  - `context://history` - Recent commit history
  - `context://status` - Current branch and HEAD info

- **Tools**:
  - `get_context` - Get the current context pack
  - `list_branches` - List all branches
  - `switch_branch` - Switch to a different branch
  - `create_checkpoint` - Create a summary checkpoint

## Usage

### Run Standalone

```bash
npm run mcp
```

Or with a specific project path:

```bash
npx tsx mcp-server/index.ts /path/to/your/project
```

### Connect from Claude Desktop

Add to your Claude Desktop config (`%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "context-git": {
      "command": "npx",
      "args": ["tsx", "D:/ContextTree/mcp-server/index.ts", "D:/ContextTree"],
      "cwd": "D:/ContextTree"
    }
  }
}
```

### Connect from Antigravity

In your workspace settings or `.antigravity/mcp.json`:

```json
{
  "mcpServers": {
    "context-git": {
      "command": "npx",
      "args": ["tsx", "D:/ContextTree/mcp-server/index.ts", "D:/ContextTree"]
    }
  }
}
```

## Testing

Once connected, Claude/Antigravity can:

1. Read your conversation context via `context://current`
2. List your modules via `context://modules`
3. Use tools like `get_context`, `switch_branch`, `create_checkpoint`

## Multi-project mode (ContextTree + projects/*)

The server can serve multiple projects from one process:
- Base path: `D:/ContextTree`
- Allowed project roots: `D:/ContextTree` and folders under `D:/ContextTree/projects/*`

Pass `project_root` in each MCP tool call:

```json
{
  "project_root": "D:/ContextTree/projects/my-app",
  "branch": "main"
}
```

Each project gets its own `.tree/` inside that project root.
