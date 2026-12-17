# Agentic Browser — visual browser-workflow app

Pure client-side, mobile-friendly n8n-style workflow canvas that runs browser-action nodes against the live DOM.

**Stack:** React 19 + TypeScript + Vite + Tailwind CSS 4 + @xyflow/react + lucide-react + html-to-image. No backend. Optional Capacitor Android wrapper.

## Run
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
```

## Architecture
- `src/App.tsx` — UI: canvas, palette, inspector, presets, save/load (localStorage), JSON export/import, AI command bar + mic, settings, MCP & logs. Desktop split view; mobile bottom tabs (Canvas, Live Page, AI Brain, MCP & Logs).
- `src/Sandbox.tsx` — built-in Live Target Page (`#sandbox-root`): reader with Next button that pops an ad-blocker overlay, search, comments.
- `src/lib/engine.ts` — execution engine: walks the graph along edges from Trigger nodes, highlights nodes (running/success/error/skipped), logs timings/outputs, shares `vars` (`{{vars.name}}`). Target root: sandbox or host `document`.
- `src/lib/blocker.ts` — overlay killer (hides ad/modal/paywall overlays, unlocks scroll).
- `src/lib/ai.ts` — AI bridge. `src/lib/mcp.ts` — MCP-style tool registry.

## Nodes (v1)
trigger, click, type, navigate, wait, toggleBlocker, extractText, screenshot, condition (if/else), aiStep, mcpTool.

Presets: **Tap Next & Disable Ad-Blocker Overlay**, Search & Extract Results, Comment If Overlay Gone.

## AI bridge
Settings → Primary provider: **Ollama** (default `http://localhost:11434`, `qwen2.5:0.5b`; presets llama3.2:1b, smollm2:360m), **OpenAI-compatible** (custom base URL/model/key), **Anthropic**. Chain: primary → fallback provider → built-in offline intent parser. The model gets the intent plus a compact page-state snapshot and returns JSON actions (`run_workflow`, `add_node`, `update_node`, `remove_node`, `connect_nodes`, `load_preset`, `reply`). Voice input uses the Web Speech API.

Ollama CORS: start Ollama with `OLLAMA_ORIGINS=* ollama serve`.

## MCP registry
`listTools()` / `callTool(name, args)` with JSON Schema. Built-ins: dom_query, dom_remove_overlays, http_fetch, local_storage, clipboard_write. Add remote MCP Streamable-HTTP servers (tools/list, tools/call) or REST webhook tools from the MCP & Logs panel.

## Android APK
`.github/workflows/build-apk.yml` builds, signs and publishes `agentic-browser-release.apk` to GitHub Releases on pushes to main / v* tags.
