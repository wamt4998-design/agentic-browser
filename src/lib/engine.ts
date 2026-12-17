import { toPng } from 'html-to-image'
import type { Workflow, WFNode, LogEntry, Vars, TargetMode, RunStatus } from './types'
import { setBlocker, isBlockerEnabled } from './blocker'
import { callTool } from './mcp'

export interface RunHooks {
  onStatus: (nodeId: string, status: RunStatus) => void
  onLog: (entry: LogEntry) => void
  onVars: (vars: Vars) => void
  askAI?: (prompt: string) => Promise<string>
}

export interface RunResult { vars: Vars; ok: boolean }

export function targetRoot(mode: TargetMode): HTMLElement {
  if (mode === 'sandbox') return document.getElementById('sandbox-root') ?? document.body
  return document.body
}

const inAppUI = (el: Element, mode: TargetMode) => mode === 'host' && !!el.closest('[data-ab-ui]')

export function qsa(root: ParentNode, selector: string, mode: TargetMode): HTMLElement[] {
  if (!selector.trim()) return []
  try { return ([...root.querySelectorAll(selector)] as HTMLElement[]).filter((e) => !inAppUI(e, mode)) } catch { return [] }
}

export function findByText(root: ParentNode, text: string, mode: TargetMode): HTMLElement | null {
  const needle = text.trim().toLowerCase()
  if (!needle) return null
  const els = ([...root.querySelectorAll('button, a, [role="button"], input[type="submit"], summary, label, span, div, li, p')] as HTMLElement[])
    .filter((e) => !inAppUI(e, mode))
  const vis = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const label = (e: HTMLElement) => ((e as HTMLInputElement).value && e.tagName === 'INPUT' ? (e as HTMLInputElement).value : e.textContent || '').trim().toLowerCase()
  const exact = els.filter((e) => label(e) === needle && vis(e))
  const partial = els.filter((e) => label(e).includes(needle) && vis(e))
  const pick = exact.length ? exact : partial
  // Prefer clickable, then smallest (deepest) match
  pick.sort((a, b) => {
    const ca = /BUTTON|A/.test(a.tagName) ? 0 : 1, cb = /BUTTON|A/.test(b.tagName) ? 0 : 1
    return ca - cb || (a.textContent || '').length - (b.textContent || '').length
  })
  return pick[0] ?? null
}

export function interp(s: string, vars: Vars): string {
  return (s ?? '').replace(/\{\{\s*vars\.([\w.-]+)\s*\}\}/g, (_, k) => {
    const v = vars[k]
    return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))

function realClick(el: HTMLElement) {
  el.scrollIntoView({ block: 'center', inline: 'center' })
  const opts = { bubbles: true, cancelable: true, composed: true }
  el.dispatchEvent(new PointerEvent('pointerdown', opts))
  el.dispatchEvent(new MouseEvent('mousedown', opts))
  el.dispatchEvent(new PointerEvent('pointerup', opts))
  el.dispatchEvent(new MouseEvent('mouseup', opts))
  el.click()
  const prev = el.style.outline
  el.style.outline = '3px solid #f59e0b'
  setTimeout(() => { el.style.outline = prev }, 600)
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value); else el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

let logSeq = 0
const log = (h: RunHooks, e: Omit<LogEntry, 'id' | 'at'>) => h.onLog({ ...e, id: 'l' + logSeq++, at: Date.now() })

export async function runWorkflow(wf: Workflow, mode: TargetMode, hooks: RunHooks, seed: Vars = {}): Promise<RunResult> {
  const vars: Vars = { ...seed }
  const root = targetRoot(mode)
  const byId = new Map(wf.nodes.map((n) => [n.id, n]))
  const out = new Map<string, typeof wf.edges>()
  const hasIn = new Set<string>()
  for (const e of wf.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue
    out.set(e.source, [...(out.get(e.source) ?? []), e])
    hasIn.add(e.target)
  }
  let starts = wf.nodes.filter((n) => n.data.kind === 'trigger')
  if (!starts.length) starts = wf.nodes.filter((n) => !hasIn.has(n.id))
  wf.nodes.forEach((n) => hooks.onStatus(n.id, 'idle'))

  const visited = new Set<string>()
  const queue: string[] = starts.map((n) => n.id)
  const reached = new Set<string>(queue)
  let ok = true
  log(hooks, { label: wf.name, status: 'info', message: `Run started (${wf.nodes.length} nodes, target: ${mode === 'sandbox' ? '#sandbox-root' : 'document'})` })

  const exec = async (node: WFNode): Promise<{ branch?: 'true' | 'false'; message: string; image?: string }> => {
    const c = node.data.config
    const sel = interp(c.selector ?? '', vars)
    switch (node.data.kind) {
      case 'trigger':
        return { message: `Triggered (${c.mode || 'manual'})` }
      case 'click': {
        const el = qsa(root, sel, mode)[0] ?? findByText(root, interp(c.text ?? '', vars), mode)
        if (!el) throw new Error(`No element for ${sel || c.text}`)
        realClick(el)
        await nextFrame()
        return { message: `Clicked <${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> "${(el.textContent || '').trim().slice(0, 40)}"` }
      }
      case 'type': {
        const el = qsa(root, sel, mode)[0] as HTMLInputElement | HTMLTextAreaElement | undefined
        if (!el) throw new Error(`No input for ${sel}`)
        el.focus()
        const text = interp(c.text ?? '', vars)
        if (el.isContentEditable) { el.textContent = text; el.dispatchEvent(new Event('input', { bubbles: true })) }
        else setNativeValue(el, c.clear === 'false' ? el.value + text : text)
        return { message: `Typed "${text}" into ${sel}` }
      }
      case 'navigate': {
        const t = interp(c.target ?? '', vars).trim()
        if (mode === 'sandbox' && !/^(https?:|\/|#)/.test(t)) {
          window.dispatchEvent(new CustomEvent('ab:navigate', { detail: t }))
          await nextFrame()
          return { message: `Sandbox navigated to "${t}"` }
        }
        if (t.startsWith('#')) { location.hash = t; return { message: `Hash -> ${t}` } }
        if (mode === 'sandbox') { window.dispatchEvent(new CustomEvent('ab:navigate', { detail: t.replace(/^#/, '') })); return { message: `Sandbox -> ${t}` } }
        location.href = t
        return { message: `Navigating to ${t}` }
      }
      case 'wait': {
        if (c.mode === 'delay' || (!sel && c.mode !== 'selector')) {
          const ms = Number(c.ms || 500)
          await sleep(ms)
          return { message: `Waited ${ms} ms` }
        }
        const timeout = Number(c.timeout || 5000)
        const t0 = performance.now()
        while (performance.now() - t0 < timeout) {
          const el = qsa(targetRoot(mode), sel, mode)[0]
          if (el) return { message: `Found ${sel} after ${Math.round(performance.now() - t0)} ms` }
          await sleep(80)
        }
        throw new Error(`Timeout waiting for ${sel}`)
      }
      case 'toggleBlocker': {
        const extra = (c.selectors || '').split(',').map((s) => s.trim()).filter(Boolean)
        const want = c.action === 'toggle' ? !isBlockerEnabled() : c.action !== 'enable' ? true : false
        // "disable" overlay == blocker ON (kills overlays); "enable" overlay == blocker OFF
        setBlocker(want, extra)
        await nextFrame()
        return { message: `Overlay killer ${want ? 'ON — overlays hidden, scroll unlocked' : 'OFF'}` }
      }
      case 'extractText': {
        const els = qsa(targetRoot(mode), sel, mode)
        if (!els.length) throw new Error(`No element for ${sel}`)
        const texts = els.map((e) => (typeof (e as HTMLInputElement).value === 'string' && /^(INPUT|TEXTAREA)$/.test(e.tagName) ? (e as HTMLInputElement).value : (e.innerText || e.textContent || '')).trim())
        const val = c.all === 'true' ? texts : texts[0]
        vars[c.variable || 'extracted'] = val
        hooks.onVars({ ...vars })
        const preview = Array.isArray(val) ? val.join(' | ') : val
        return { message: `vars.${c.variable || 'extracted'} = "${preview.slice(0, 160)}${preview.length > 160 ? '…' : ''}"` }
      }
      case 'screenshot': {
        const el = (sel ? qsa(targetRoot(mode), sel, mode)[0] : targetRoot(mode)) as HTMLElement | undefined
        if (!el) throw new Error(`No element for ${sel}`)
        const img = await toPng(el, { cacheBust: true, pixelRatio: 1, backgroundColor: '#ffffff' })
        vars.screenshot = img
        hooks.onVars({ ...vars })
        return { message: `Captured ${Math.round(img.length / 1024)} KB PNG`, image: img }
      }
      case 'condition': {
        const r = targetRoot(mode)
        const v = interp(c.value ?? '', vars)
        let res = false
        const found = qsa(r, sel, mode).filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
        switch (c.check) {
          case 'exists': res = found.length > 0; break
          case 'notExists': res = found.length === 0; break
          case 'textContains': res = found.some((e) => (e.textContent || '').toLowerCase().includes(v.toLowerCase())); break
          case 'varEquals': { const [k, ...rest] = v.split('='); res = String(vars[k.trim()] ?? '') === rest.join('=').trim(); break }
          case 'varContains': { const [k, ...rest] = v.split('='); res = String(vars[k.trim()] ?? '').includes(rest.join('=').trim()); break }
        }
        return { branch: res ? 'true' : 'false', message: `${c.check} -> ${res ? 'if (true)' : 'else (false)'}` }
      }
      case 'aiStep': {
        if (!hooks.askAI) throw new Error('No AI bridge')
        const reply = await hooks.askAI(interp(c.prompt ?? '', vars))
        vars[c.variable || 'ai'] = reply
        hooks.onVars({ ...vars })
        return { message: `AI: ${reply.slice(0, 200)}` }
      }
      case 'mcpTool': {
        let args: Record<string, unknown> = {}
        try { args = JSON.parse(interp(c.args || '{}', vars)) } catch { throw new Error('Invalid JSON args') }
        const result = await callTool(c.tool, args)
        vars[c.variable || 'tool'] = result
        hooks.onVars({ ...vars })
        return { message: `${c.tool} -> ${JSON.stringify(result)?.slice(0, 200)}` }
      }
    }
    return { message: 'noop' }
  }

  while (queue.length) {
    const id = queue.shift()!
    if (visited.has(id)) continue
    visited.add(id)
    const node = byId.get(id)!
    hooks.onStatus(id, 'running')
    const t0 = performance.now()
    let branch: 'true' | 'false' | undefined
    try {
      const r = await exec(node)
      branch = r.branch
      hooks.onStatus(id, 'success')
      log(hooks, { nodeId: id, label: node.data.label, status: 'success', ms: Math.round(performance.now() - t0), message: r.message, image: r.image })
    } catch (err) {
      ok = false
      hooks.onStatus(id, 'error')
      log(hooks, { nodeId: id, label: node.data.label, status: 'error', ms: Math.round(performance.now() - t0), message: err instanceof Error ? err.message : String(err) })
      break
    }
    for (const e of out.get(id) ?? []) {
      if (node.data.kind === 'condition' && e.sourceHandle && e.sourceHandle !== branch) continue
      if (!visited.has(e.target)) { queue.push(e.target); reached.add(e.target) }
    }
  }
  for (const n of wf.nodes) if (!visited.has(n.id)) hooks.onStatus(n.id, 'skipped')
  log(hooks, { label: wf.name, status: ok ? 'info' : 'error', message: ok ? 'Run finished' : 'Run stopped on error' })
  return { vars, ok }
}
