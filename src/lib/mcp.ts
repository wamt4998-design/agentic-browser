import { findOverlays, setBlocker } from './blocker'
import type { TargetMode } from './types'

export interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  source: 'builtin' | 'remote' | 'webhook'
  serverId?: string
}

export interface RemoteServer {
  id: string
  name: string
  url: string
  kind: 'mcp' | 'webhook'
}

type Handler = (args: Record<string, unknown>) => unknown | Promise<unknown>

const tools = new Map<string, { def: ToolDef; handler?: Handler }>()
let servers: RemoteServer[] = loadServers()
let getTarget: () => { root: ParentNode; mode: TargetMode } = () => ({ root: document, mode: 'host' })
export function setToolTarget(fn: typeof getTarget) { getTarget = fn }

const obj = (props: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties: props, required })

function register(def: ToolDef, handler?: Handler) { tools.set(def.name, { def, handler }) }

register({ name: 'dom_query', description: 'Query elements in the target page; returns tag, text, attributes.', source: 'builtin',
  inputSchema: obj({ selector: { type: 'string' }, limit: { type: 'number' } }, ['selector']) }, (a) => {
  const { root } = getTarget()
  const limit = Number(a.limit ?? 10)
  return [...root.querySelectorAll(String(a.selector))].slice(0, limit).map((el) => ({
    tag: el.tagName.toLowerCase(), id: el.id || undefined, text: (el.textContent || '').trim().slice(0, 200),
  }))
})
register({ name: 'dom_remove_overlays', description: 'Enable the overlay killer (hides ads/modals/paywalls) and report overlays found.', source: 'builtin',
  inputSchema: obj({}) }, () => {
  const found = findOverlays(getTarget().root).length
  setBlocker(true)
  return { overlaysFound: found, blocker: 'enabled' }
})
register({ name: 'http_fetch', description: 'Fetch a URL (subject to CORS) and return text.', source: 'builtin',
  inputSchema: obj({ url: { type: 'string' }, method: { type: 'string' }, body: { type: 'string' } }, ['url']) }, async (a) => {
  const res = await fetch(String(a.url), { method: String(a.method ?? 'GET'), body: a.body ? String(a.body) : undefined })
  return { status: res.status, body: (await res.text()).slice(0, 4000) }
})
register({ name: 'local_storage', description: 'Get/set/remove a localStorage key.', source: 'builtin',
  inputSchema: obj({ op: { type: 'string', enum: ['get', 'set', 'remove'] }, key: { type: 'string' }, value: { type: 'string' } }, ['op', 'key']) }, (a) => {
  const key = 'tool:' + String(a.key)
  if (a.op === 'set') { localStorage.setItem(key, String(a.value ?? '')); return { ok: true } }
  if (a.op === 'remove') { localStorage.removeItem(key); return { ok: true } }
  return { value: localStorage.getItem(key) }
})
register({ name: 'clipboard_write', description: 'Write text to the clipboard.', source: 'builtin',
  inputSchema: obj({ text: { type: 'string' } }, ['text']) }, async (a) => {
  await navigator.clipboard.writeText(String(a.text ?? ''))
  return { ok: true }
})

function loadServers(): RemoteServer[] {
  try { return JSON.parse(localStorage.getItem('ab.mcp.servers') || '[]') } catch { return [] }
}
function saveServers() { localStorage.setItem('ab.mcp.servers', JSON.stringify(servers)) }
export const listServers = () => servers

let rpcId = 0
async function rpc(url: string, method: string, params: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
  const text = await res.text()
  let json: { result?: unknown; error?: { message?: string } }
  if (text.trimStart().startsWith('{')) json = JSON.parse(text)
  else {
    const line = text.split(/\r?\n/).find((l) => l.startsWith('data:'))
    if (!line) throw new Error('Bad MCP response')
    json = JSON.parse(line.slice(5))
  }
  if (json.error) throw new Error(json.error.message || 'MCP error')
  return json.result as Record<string, unknown>
}

export async function addServer(s: Omit<RemoteServer, 'id'>): Promise<string> {
  const server: RemoteServer = { ...s, id: 'srv' + Date.now().toString(36) }
  servers = [...servers, server]
  saveServers()
  if (server.kind === 'webhook') {
    register({ name: server.name, description: `Webhook tool at ${server.url}`, inputSchema: obj({}), source: 'webhook', serverId: server.id })
    return `Registered webhook tool "${server.name}"`
  }
  try { await rpc(server.url, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'agentic-browser', version: '0.1.0' } }) } catch { /* optional */ }
  const r = await rpc(server.url, 'tools/list', {})
  const list = (r?.tools as { name: string; description?: string; inputSchema?: Record<string, unknown> }[]) || []
  for (const t of list) register({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || obj({}), source: 'remote', serverId: server.id })
  return `Registered ${list.length} tool(s) from ${server.name}`
}

export function removeServer(id: string) {
  servers = servers.filter((s) => s.id !== id)
  saveServers()
  for (const [k, v] of tools) if (v.def.serverId === id) tools.delete(k)
}

export function listTools(): ToolDef[] { return [...tools.values()].map((t) => t.def) }

export async function callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const t = tools.get(name)
  if (!t) throw new Error(`Unknown tool: ${name}`)
  if (t.handler) return t.handler(args)
  const server = servers.find((s) => s.id === t.def.serverId)
  if (!server) throw new Error('Server missing for tool ' + name)
  if (server.kind === 'webhook') {
    const res = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
    const text = await res.text()
    try { return JSON.parse(text) } catch { return text }
  }
  const r = await rpc(server.url, 'tools/call', { name, arguments: args })
  const content = r?.content as { type: string; text?: string }[] | undefined
  if (content) return content.map((c) => c.text ?? JSON.stringify(c)).join('\n')
  return r
}
