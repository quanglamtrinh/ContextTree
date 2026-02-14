---
description: Development workflows for ContextTree (Tauri + React + MCP)
---

# User Guide & Workflows

## 📦 Setup & Installation/Cài đặt

1. **Install Dependencies/Cài đặt thư viện**:
   ```bash
   npm install
   ```
   // turbo

## 🚀 Running the App/Chạy ứng dụng

### Desktop App (Tauri + Vite)
To start the full desktop application in development mode:
```bash
npm run tauri dev
```
This command starts both the Vite frontend server and the Rust backend.

### Web-only Preview
To run just the frontend in the browser (no Rust backend capabilities):
```bash
npm run dev
```

## 🛠 Building/Build production

To build the application for production (creates an installer):
```bash
npm run tauri build
```

## 🔌 MCP Server (Model Context Protocol)

The project includes an MCP server in `mcp-server/`.

**Build MCP Server**:
```bash
npm run mcp:build
```

**Run MCP Server**:
```bash
npm run mcp
```

## 💻 CLI Tool

The project has a CLI tool accessible via `ctx`:
```bash
npm run ctx -- <command>
```
Example: `npm run ctx -- help`
