import type { NodeKind, Workflow } from './types'

export type Provider = 'ollama' | 'openai' | 'anthropic'

export interface AISettings {
  primary: Provider
  fallback: Provider | 'none'
  ollamaUrl: string
  ollamaModel: string
  openaiBase: string
  openaiModel: string
  openaiKey: string
  anthropicModel: string
  anthropicKey: string
}

export const DEFAULT_SETTINGS: AISettings = {
  primary: 'ollama', fallback: 'none',
  ollamaUrl: 'http://localhost:11434', ollamaModel: 'qwen2.5:0.5b',
  openaiBase: 'https://api.openai.com/v1', openaiModel: 'gpt-4o-mini', openaiKey: '',
  anthropicModel: 'claude-3-5-haiku-latest', anthropicKey: '',
}

export function loadSettings(): AISettings {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('ab.settings') || '{}') } } catch { return DEFAULT_SETTINGS }
}
export const saveSettings = (s: AISettings) => localStorage.setItem('ab.settings', JSON.stringify(s))

export interface PageState {
  target: string
  page: string
  url: string
  buttons: { text: string; selector: string }[]
  inputs: { selector: string; placeholder?: string }[]
  overlays: string[]
  blocker: boolean
  workflow: string
  nodes: { id: string; kind: string; label: string }[]
  presets: string[]
}

export type AIAction =
  | { action: 'run_workflow'; workflow?: string }
  | { action: 'add_node'; type: NodeKind; config?: Record<string, string>; label?: string }
  | { action: 'update_node'; id: string; config?: Record<string, string>; label?: string }
  | { action: 'remove_node'; id: string }
  | { action: 'connect_nodes'; source: string; target: string }
  | { action: 'load_preset'; preset: string }
  | { action: 'reply'; message: string }

export interface AIResponse { actions: AIAction[]; provider: string; raw: string; fellBack: boolean }

const SYSTEM = `You control a browser workflow canvas. Reply ONLY with JSON: {"actions":[...]}
Actions: {"action":"run_workflow","workflow":"<name>"}, {"action":"add_node","type":"click|type|navigate|wait|toggleBlocker|extractText|screenshot|condition|trigger|aiStep|mcpTool","config":{}}, {"action":"update_node","id":"<id>","config":{}}, {"action":"remove_node","id":"<id>"}, {"action":"connect_nodes","source":"<id>","target":"<id>"}, {"action":"load_preset","preset":"<name>"}, {"action":"reply","message":"<text>"}
If the user wants to tap Next and remove/kill/disable an ad blocker overlay, use run_workflow with "Tap Next & Disable Ad-Blocker Overlay".`

async function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms = 30000): Promise<T> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try { return await p(ctl.signal) } finally { clearTimeout(t) }
}

async function callProvider(p: Provider, s: AISettings, system: string, user: string, json: boolean): Promise<string> {
  if (p === 'ollama') {
    return withTimeout(async (signal) => {
      const r = await fetch(s.ollamaUrl.replace(/\/$/, '') + '/api/chat', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: s.ollamaModel, stream: false, ...(json ? { format: 'json' } : {}), options: { temperature: 0 },
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      })
      if (!r.ok) throw new Error(`Ollama HTTP ${r.status}`)
      return (await r.json()).message?.content ?? ''
    })
  }
  if (p === 'openai') {
    if (!s.openaiKey && !/localhost|127\.0\.0\.1/.test(s.openaiBase)) throw new Error('OpenAI-compatible API key not set')
    return withTimeout(async (signal) => {
      const r = await fetch(s.openaiBase.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', ...(s.openaiKey ? { Authorization: `Bearer ${s.openaiKey}` } : {}) },
        body: JSON.stringify({ model: s.openaiModel, temperature: 0, ...(json ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      })
      if (!r.ok) throw new Error(`API HTTP ${r.status}`)
      return (await r.json()).choices?.[0]?.message?.content ?? ''
    })
  }
  if (!s.anthropicKey) throw new Error('Anthropic API key not set')
  return withTimeout(async (signal) => {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': s.anthropicKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: s.anthropicModel, max_tokens: 512, system, messages: [{ role: 'user', content: user }] }),
    })
    if (!r.ok) throw new Error(`Anthropic HTTP ${r.status}`)
    return (await r.json()).content?.[0]?.text ?? ''
  })
}

/** Try primary, then fallback. Returns null if no model reachable. */
export async function complete(s: AISettings, system: string, user: string, json = true): Promise<{ text: string; provider: string } | null> {
  const chain: Provider[] = [s.primary, ...(s.fallback !== 'none' && s.fallback !== s.primary ? [s.fallback] : [])]
  for (const p of chain) {
    try { const text = await callProvider(p, s, system, user, json); if (text) return { text, provider: p } } catch { /* next */ }
  }
  return null
}

export function parseActions(raw: string): AIAction[] | null {
  const m = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
  if (!m) return null
  let obj: unknown
  try { obj = JSON.parse(m[0]) } catch { return null }
  const list: unknown[] = Array.isArray(obj) ? obj : Array.isArray((obj as { actions?: unknown[] }).actions) ? (obj as { actions: unknown[] }).actions : [obj]
  const valid = new Set(['run_workflow', 'add_node', 'update_node', 'remove_node', 'connect_nodes', 'load_preset', 'reply'])
  const kinds = new Set(['trigger', 'click', 'type', 'navigate', 'wait', 'toggleBlocker', 'extractText', 'screenshot', 'condition', 'aiStep', 'mcpTool'])
  const out: AIAction[] = []
  for (const a of list as Record<string, unknown>[]) {
    if (!a || typeof a !== 'object') continue
    const act = String(a.action ?? a.type_ ?? '')
    if (!valid.has(act)) continue
    if (act === 'add_node') {
      const t = String(a.type ?? a.node ?? '')
      const norm = kinds.has(t) ? t : [...kinds].find((k) => k.toLowerCase() === t.toLowerCase().replace(/[_\s-]/g, ''))
      if (!norm) continue
      out.push({ action: 'add_node', type: norm as NodeKind, config: (a.config as Record<string, string>) || {}, label: a.label as string | undefined })
    } else out.push(a as unknown as AIAction)
  }
  return out.length ? out : null
}

const KIND_WORDS: [RegExp, NodeKind][] = [
  [/toggle|block/, 'toggleBlocker'], [/screenshot|snapshot|capture/, 'screenshot'], [/extract|read|scrape/, 'extractText'],
  [/wait|delay|pause/, 'wait'], [/type|input/, 'type'], [/navigate|go to|open/, 'navigate'], [/condition|if\b|branch/, 'condition'],
  [/ai step|ai node/, 'aiStep'], [/tool|mcp/, 'mcpTool'], [/trigger|start/, 'trigger'], [/click|tap|press/, 'click'],
]

/** Deterministic offline parser so commands work with zero setup. */
export function localIntent(text: string, wf: Workflow, presets: string[]): AIAction[] {
  const t = text.toLowerCase().trim()
  const presetHit = presets.find((p) => t.includes(p.toLowerCase()))
  if (/\b(add|insert|create)\b/.test(t) && /node/.test(t)) {
    const k = KIND_WORDS.find(([re]) => re.test(t.replace(/\bnode\b/, '')))?.[1] ?? 'click'
    return [{ action: 'add_node', type: k }]
  }
  if (/\b(remove|delete)\b/.test(t) && /node/.test(t)) {
    const last = wf.nodes[wf.nodes.length - 1]
    return last ? [{ action: 'remove_node', id: last.id }] : [{ action: 'reply', message: 'No nodes to remove.' }]
  }
  if (/\b(load|open)\b.*preset/.test(t) && presetHit) return [{ action: 'load_preset', preset: presetHit }]
  if (presetHit && !/run|execute|start|do/.test(t)) return [{ action: 'load_preset', preset: presetHit }]
  const wantsNext = /next/.test(t)
  const wantsBlock = /block|overlay|ad\b|ads|popup|paywall/.test(t)
  if ((wantsNext && wantsBlock) || /flagship|demo/.test(t) || (wantsBlock && /(kill|disable|remove|close|dismiss)/.test(t)))
    return [{ action: 'run_workflow', workflow: 'Tap Next & Disable Ad-Blocker Overlay' }]
  if (/search/.test(t)) return [{ action: 'run_workflow', workflow: 'Search & Extract Results' }]
  if (/comment/.test(t)) return [{ action: 'run_workflow', workflow: 'Comment If Overlay Gone' }]
  if (wantsNext) return [{ action: 'add_node', type: 'click', config: { text: 'Next' }, label: 'Tap Next' }, { action: 'run_workflow' }]
  if (/screenshot|snapshot/.test(t)) return [{ action: 'add_node', type: 'screenshot' }]
  if (/\b(run|execute|start|go)\b/.test(t)) return [{ action: 'run_workflow' }]
  if (/clear|reset/.test(t) && /canvas|workflow/.test(t)) return [{ action: 'reply', message: 'Use the Clear button on the canvas toolbar.' }]
  const m = t.match(/(?:click|tap|press)\s+(?:on\s+)?(?:the\s+)?["']?([^"']+)["']?/)
  if (m) return [{ action: 'add_node', type: 'click', config: { text: m[1].replace(/\s+button$/, '') }, label: `Tap ${m[1]}` }, { action: 'run_workflow' }]
  return [{ action: 'reply', message: `I didn't understand "${text}". Try "tap next and kill the ad blocker", "run", or "add a wait node".` }]
}

export async function interpret(text: string, state: PageState, wf: Workflow, s: AISettings): Promise<AIResponse> {
  const user = `Intent: ${text}\nPage state: ${JSON.stringify(state)}`
  const res = await complete(s, SYSTEM, user, true)
  if (res) {
    const actions = parseActions(res.text)
    if (actions) return { actions, provider: res.provider, raw: res.text, fellBack: false }
  }
  return { actions: localIntent(text, wf, state.presets), provider: 'local-parser', raw: res?.text ?? '', fellBack: true }
}

export function snapshotPage(root: HTMLElement, mode: string, page: string, wf: Workflow, presets: string[], blocker: boolean, overlays: string[]): PageState {
  const sel = (e: Element) => (e.id ? '#' + e.id : e.getAttribute('data-testid') ? `[data-testid="${e.getAttribute('data-testid')}"]` : e.tagName.toLowerCase())
  const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const buttons = [...root.querySelectorAll('button, a, [role="button"]')].filter(vis).slice(0, 15)
    .map((e) => ({ text: (e.textContent || '').trim().slice(0, 30), selector: sel(e) }))
  const inputs = [...root.querySelectorAll('input, textarea')].filter(vis).slice(0, 8)
    .map((e) => ({ selector: sel(e), placeholder: e.getAttribute('placeholder') || undefined }))
  return { target: mode, page, url: location.href.slice(0, 120), buttons, inputs, overlays, blocker, workflow: wf.name,
    nodes: wf.nodes.map((n) => ({ id: n.id, kind: n.data.kind, label: n.data.label })), presets }
}
