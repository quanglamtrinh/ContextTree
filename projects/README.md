# Projects Workspace

This folder stores external projects that reuse the ContextTree MCP server.

Rules:
- Each project keeps its own `.tree/` state inside that project root.
- MCP tool calls must include `project_root` set to the absolute path of the active project.
- Do not share one `.tree/` across multiple projects.

Example project roots:
- `D:/ContextTree/projects/api-service`
- `D:/ContextTree/projects/web-client`
