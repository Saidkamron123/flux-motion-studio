# ln-motion MCP server

Dependency-free MCP server (Node.js 18+) for **TGS Editor** and **Flux Motion Studio**.

- MCP over stdio (JSON-RPC 2.0)
- Local bridge on `http://127.0.0.1:47821`; the apps long-poll it for commands (inside the Windows shell the window relays them to the page)
- Environment: `LN_BRIDGE_PORT` (default 47821), `LN_BIN` (folder with the `.exe` files for `apps_launch`)

```bash
claude mcp add -s user ln-motion -- node /path/to/server.js
```

Typical flow for an agent: `apps_status` → `apps_launch` → `flux_capabilities` → build the scene with `flux_add_layer` / `flux_add_keyframes` / `flux_add_effect` → check with `flux_preview` → `flux_export`.
