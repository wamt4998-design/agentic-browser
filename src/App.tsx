import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position, addEdge, useReactFlow,
  type Connection, type NodeProps, type NodeTypes,
} from '@xyflow/react'
import { Play, Plus, Trash2, Save, Download, Upload, Mic, Send, Settings as SettingsIcon, Workflow as WfIcon, Globe, Sparkles, Wrench, X, Copy } from 'lucide-react'
import type { Workflow, WFNode, WFEdge, NodeKind, LogEntry, Vars, TargetMode, RunStatus } from './lib/types'
import { NODE_DEFS, NODE_KINDS } from './lib/defs'
import { presets, makeNode, uid } from './lib/presets'
import { runWorkflow, targetRoot } from './lib/engine'
import { isBlockerEnabled, onBlockerChange, findOverlays, setBlocker } from './lib/blocker'
import { listTools, callTool, setToolTarget, addServer, listServers, removeServer } from './lib/mcp'
import { loadSettings, saveSettings, interpret, complete, snapshotPage, type AISettings, type AIAction, type Provider } from './lib/ai'
import Sandbox from './Sandbox'

const LS_WF = 'ab.workflow'
const LS_SAVED = 'ab.saved'

function WFNodeView({ data, selected }: NodeProps<WFNode>) {
  const def = NODE_DEFS[data.kind]
  const st = data.status ?? 'idle'
  const ring = st === 'running' ? 'ring-4 ring-amber-400 animate-pulse' : st === 'success' ? 'ring-4 ring-emerald-400' : st === 'error' ? 'ring-4 ring-rose-500' : st === 'skipped' ? 'opacity-40' : selected ? 'ring-2 ring-blue-500' : ''
  const summary = Object.entries(data.config).filter(([, v]) => v).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join(' · ')
  return (
    <div className={`min-w-[170px] rounded-lg border bg-white px-3 py-2 text-xs shadow ${ring}`} style={{ borderColor: def.color, borderLeftWidth: 5 }}>
      {data.kind !== 'trigger' && <Handle type="target" position={Position.Left} style={{ width: 12, height: 12 }} />}
      <div className="font-semibold" style={{ color: def.color }}>{data.label}</div>
      <div className="text-[10px] text-slate-500">{data.kind}{st !== 'idle' ? ` · ${st}` : ''}</div>
      {summary && <div className="mt-1 max-w-[200px] truncate text-[10px] text-slate-600">{summary}</div>}
      {data.kind === 'condition' ? (
        <>
          <Handle id="true" type="source" position={Position.Right} style={{ top: '30%', width: 12, height: 12, background: '#16a34a' }} />
          <Handle id="false" type="source" position={Position.Right} style={{ top: '70%', width: 12, height: 12, background: '#dc2626' }} />
        </>
      ) : <Handle type="source" position={Position.Right} style={{ width: 12, height: 12 }} />}
    </div>
  )
}
const nodeTypes: NodeTypes = { wf: WFNodeView }

function loadInitial(): Workflow {
  try { const s = localStorage.getItem(LS_WF); if (s) return JSON.parse(s) } catch { /* ignore */ }
  return presets()[0]
}

type Tab = 'canvas' | 'page' | 'ai' | 'tools'

function AppInner() {
  const [wf, setWf] = useState<Workflow>(loadInitial)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [vars, setVars] = useState<Vars>({})
  const [mode, setMode] = useState<TargetMode>('sandbox')
  const [page, setPage] = useState('home')
  const [running, setRunning] = useState(false)
  const [tab, setTab] = useState<Tab>('canvas')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState<AISettings>(loadSettings)
  const [blocker, setBlockerState] = useState(isBlockerEnabled())
  const [cmd, setCmd] = useState('')
  const [chat, setChat] = useState<{ who: string; text: string }[]>([])
  const [thinking, setThinking] = useState(false)
  const [listening, setListening] = useState(false)
  const [saved, setSaved] = useState<Workflow[]>(() => { try { return JSON.parse(localStorage.getItem(LS_SAVED) || '[]') } catch { return [] } })
  const [mcpTick, setMcpTick] = useState(0)
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  useEffect(() => { const mq = window.matchMedia('(min-width: 768px)'); const h = () => setIsDesktop(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, [])
  const presetList = useMemo(() => presets(), [])
  const rf = useReactFlow()
  const wfRef = useRef(wf); wfRef.current = wf
  const modeRef = useRef(mode); modeRef.current = mode
  const settingsRef = useRef(settings); settingsRef.current = settings
  const pageRef = useRef(page); pageRef.current = page
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => onBlockerChange(setBlockerState), [])
  useEffect(() => { localStorage.setItem(LS_WF, JSON.stringify({ ...wf, nodes: wf.nodes.map((n) => ({ ...n, data: { ...n.data, status: 'idle' } })) })) }, [wf])
  useEffect(() => { setToolTarget(() => ({ root: targetRoot(modeRef.current), mode: modeRef.current })) }, [])

  const setStatus = useCallback((id: string, status: RunStatus) => setWf((w) => ({ ...w, nodes: w.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, status } } : n)) })), [])
  const addLog = useCallback((e: LogEntry) => setLogs((l) => [...l.slice(-199), e]), [])

  const askAI = useCallback(async (prompt: string) => {
    const snap = snapshotPage(targetRoot(modeRef.current), modeRef.current, pageRef.current, wfRef.current, presets().map((p) => p.name), isBlockerEnabled(), [])
    const r = await complete(settingsRef.current, 'You are a helpful browser assistant. Answer briefly.', `${prompt}\nPage: ${JSON.stringify(snap)}`, false)
    return r ? r.text : `[offline] ${prompt}`
  }, [])

  const run = useCallback(async (w?: Workflow) => {
    const target = w ?? wfRef.current
    setRunning(true)
    try {
      await runWorkflow(target, modeRef.current, { onStatus: setStatus, onLog: addLog, onVars: setVars, askAI })
    } finally { setRunning(false) }
  }, [setStatus, addLog, askAI])

  // DOM-event triggers
  useEffect(() => {
    const trig = wf.nodes.filter((n) => n.data.kind === 'trigger' && n.data.config.mode === 'domEvent' && n.data.config.selector)
    if (!trig.length) return
    const h = (e: Event) => {
      const t = e.target as Element
      if (trig.some((n) => { try { return t.closest(n.data.config.selector) } catch { return false } })) void run()
    }
    document.addEventListener('click', h, true)
    return () => document.removeEventListener('click', h, true)
  }, [wf.nodes, run])

  const addNode = useCallback((kind: NodeKind, config: Record<string, string> = {}, label?: string) => {
    const w = wfRef.current
    const last = [...w.nodes].sort((a, b) => b.position.x - a.position.x)[0]
    const n = makeNode(kind, last ? last.position.x + 230 : 40, last ? last.position.y : 80, config, label)
    const edges: WFEdge[] = last && last.data.kind !== 'condition' ? [{ id: uid('e'), source: last.id, target: n.id }] : []
    setWf({ ...w, nodes: [...w.nodes, n], edges: [...w.edges, ...edges] })
    setSelectedId(n.id)
    setPaletteOpen(false)
    return n
  }, [])

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const kind = e.dataTransfer.getData('application/ab-node') as NodeKind
    if (!kind) return
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    const n = makeNode(kind, pos.x, pos.y)
    setWf((w) => ({ ...w, nodes: [...w.nodes, n] }))
  }

  const applyActions = useCallback(async (actions: AIAction[]) => {
    const notes: string[] = []
    for (const a of actions) {
      switch (a.action) {
        case 'load_preset': {
          const p = presets().find((x) => x.name.toLowerCase() === String(a.preset).toLowerCase()) ?? presets().find((x) => x.name.toLowerCase().includes(String(a.preset).toLowerCase()))
          if (p) { setWf(p); wfRef.current = p; notes.push(`Loaded preset "${p.name}"`) } else notes.push(`Preset not found: ${a.preset}`)
          break
        }
        case 'add_node': { const n = addNode(a.type, a.config ?? {}, a.label); notes.push(`Added ${n.data.label} node`); break }
        case 'update_node': setWf((w) => ({ ...w, nodes: w.nodes.map((n) => (n.id === a.id || n.data.label === a.id ? { ...n, data: { ...n.data, label: a.label ?? n.data.label, config: { ...n.data.config, ...(a.config ?? {}) } } } : n)) })); notes.push(`Updated node ${a.id}`); break
        case 'remove_node': setWf((w) => ({ ...w, nodes: w.nodes.filter((n) => n.id !== a.id && n.data.label !== a.id), edges: w.edges.filter((e) => e.source !== a.id && e.target !== a.id) })); notes.push(`Removed node ${a.id}`); break
        case 'connect_nodes': setWf((w) => ({ ...w, edges: addEdge({ id: uid('e'), source: a.source, target: a.target }, w.edges) })); notes.push(`Connected ${a.source} → ${a.target}`); break
        case 'run_workflow': {
          let target = wfRef.current
          if (a.workflow) {
            const p = presets().find((x) => x.name.toLowerCase() === a.workflow!.toLowerCase()) ?? saved.find((x) => x.name.toLowerCase() === a.workflow!.toLowerCase())
              ?? (a.workflow === wfRef.current.name ? wfRef.current : undefined)
            if (p) { target = { ...p, id: uid('wf') }; setWf(target); wfRef.current = target }
          }
          notes.push(`Running "${target.name}"`)
          await new Promise((r) => setTimeout(r, 60))
          await run(target)
          break
        }
        case 'reply': notes.push(a.message); break
      }
    }
    return notes.join(' · ')
  }, [addNode, run, saved])

  const sendCmd = useCallback(async (text: string) => {
    if (!text.trim()) return
    setCmd('')
    setChat((c) => [...c, { who: 'you', text }])
    setThinking(true)
    try {
      const root = targetRoot(modeRef.current)
      const overlays = findOverlays(root).map((e) => (e as HTMLElement).className?.toString().slice(0, 40) || e.tagName)
      const snap = snapshotPage(root, modeRef.current, pageRef.current, wfRef.current, presets().map((p) => p.name), isBlockerEnabled(), overlays)
      const res = await interpret(text, snap, wfRef.current, settingsRef.current)
      const note = await applyActions(res.actions)
      setChat((c) => [...c, { who: `ai (${res.provider})`, text: `${note}\n${JSON.stringify(res.actions)}` }])
    } catch (e) {
      setChat((c) => [...c, { who: 'error', text: String(e) }])
    } finally { setThinking(false) }
  }, [applyActions])

  const listen = () => {
    const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition
    if (!SR) { setChat((c) => [...c, { who: 'error', text: 'Speech recognition not supported in this browser. Type your command instead.' }]); return }
    const rec = new SR()
    rec.lang = 'en-US'; rec.interimResults = false
    rec.onresult = (e) => { const t = e.results[0][0].transcript; setCmd(t); void sendCmd(t) }
    rec.onend = () => setListening(false)
    rec.onerror = () => setListening(false)
    setListening(true)
    rec.start()
  }

  const selected = wf.nodes.find((n) => n.id === selectedId) ?? null
  const updateSel = (patch: Partial<{ label: string; config: Record<string, string> }>) =>
    setWf((w) => ({ ...w, nodes: w.nodes.map((n) => (n.id === selectedId ? { ...n, data: { ...n.data, ...patch, config: { ...n.data.config, ...(patch.config ?? {}) } } } : n)) }))
  const deleteSel = () => { setWf((w) => ({ ...w, nodes: w.nodes.filter((n) => n.id !== selectedId), edges: w.edges.filter((e) => e.source !== selectedId && e.target !== selectedId) })); setSelectedId(null) }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${wf.name.replace(/\W+/g, '_')}.json`; a.click()
  }
  const importJson = async (f: File) => { try { const j = JSON.parse(await f.text()); if (j.nodes && j.edges) setWf({ id: uid('wf'), name: j.name || 'Imported', nodes: j.nodes, edges: j.edges }) } catch { alert('Invalid workflow JSON') } }
  const saveNamed = () => { const list = [...saved.filter((s) => s.name !== wf.name), wf]; setSaved(list); localStorage.setItem(LS_SAVED, JSON.stringify(list)) }

  const bookmarklet = useMemo(() => `javascript:(function(){var u=prompt('Agentic Browser app URL','${location.origin + location.pathname}');if(!u)return;var f=document.createElement('iframe');f.src=u+(u.includes('?')?'&':'?')+'host=1';f.style.cssText='position:fixed;right:0;top:0;width:min(480px,100vw);height:100vh;z-index:2147483647;border:0;box-shadow:-4px 0 20px #0004';document.body.appendChild(f);})()`, [])
  useEffect(() => { if (new URLSearchParams(location.search).get('host') === '1' && window.parent !== window) setMode('host') }, [])

  const btn = 'touch-target inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 active:bg-slate-100'

  const palette = (
    <div className="space-y-1">
      {NODE_KINDS.map((k) => (
        <button key={k} draggable onDragStart={(e) => e.dataTransfer.setData('application/ab-node', k)} onClick={() => addNode(k)}
          className="touch-target flex w-full items-center gap-2 rounded-lg border bg-white px-2 py-2 text-left text-sm hover:bg-slate-50" style={{ borderLeft: `5px solid ${NODE_DEFS[k].color}` }}>
          <Plus size={14} /> <span><b>{NODE_DEFS[k].title}</b><br /><span className="text-[11px] text-slate-500">{NODE_DEFS[k].description}</span></span>
        </button>
      ))}
    </div>
  )

  const inspector = selected ? (
    <div className="space-y-2 text-sm">
      <div className="flex items-center justify-between"><b>{NODE_DEFS[selected.data.kind].title}</b><button className={btn} onClick={() => setSelectedId(null)}><X size={16} /></button></div>
      <label className="block text-xs">Label<input className="mt-1 w-full rounded border px-2 py-2" value={selected.data.label} onChange={(e) => updateSel({ label: e.target.value })} /></label>
      {NODE_DEFS[selected.data.kind].fields.map((f) => (
        <label key={f.key} className="block text-xs">{f.label}
          {f.type === 'select' ? (
            <select className="mt-1 w-full rounded border px-2 py-2" value={selected.data.config[f.key] ?? ''} onChange={(e) => updateSel({ config: { [f.key]: e.target.value } })}>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
          ) : f.type === 'textarea' ? (
            <textarea className="mt-1 w-full rounded border px-2 py-2" rows={3} value={selected.data.config[f.key] ?? ''} onChange={(e) => updateSel({ config: { [f.key]: e.target.value } })} />
          ) : (
            <input type={f.type === 'number' ? 'number' : 'text'} placeholder={f.placeholder} className="mt-1 w-full rounded border px-2 py-2" value={selected.data.config[f.key] ?? ''} onChange={(e) => updateSel({ config: { [f.key]: e.target.value } })} />
          )}
        </label>
      ))}
      <button className={`${btn} w-full text-rose-600`} onClick={deleteSel}><Trash2 size={16} /> Delete node</button>
    </div>
  ) : <p className="text-xs text-slate-500">Select a node to edit it. Drag between handles to connect; select an edge and press Delete to remove.</p>

  const commandBar = (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void sendCmd(cmd) }}>
      <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder='Say or type: "tap next and kill the ad blocker"' className="touch-target min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm" />
      <button type="button" onClick={listen} className={`${btn} ${listening ? 'bg-rose-100' : ''}`} aria-label="Voice"><Mic size={18} /></button>
      <button type="submit" className={`${btn} bg-indigo-600 text-white`} disabled={thinking} aria-label="Send"><Send size={18} /></button>
    </form>
  )

  const canvasPanel = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b bg-slate-50 p-1">
        <input className="min-w-[120px] flex-1 rounded border px-2 py-2 text-sm" value={wf.name} onChange={(e) => setWf({ ...wf, name: e.target.value })} />
        <button className={`${btn} bg-emerald-600 text-white`} onClick={() => run()} disabled={running}><Play size={16} /> {running ? 'Running…' : 'Run'}</button>
        <button className={btn} onClick={() => setPaletteOpen(true)}><Plus size={16} /> Add Node</button>
        <select className="touch-target rounded border px-2 text-sm" value="" onChange={(e) => { const v = e.target.value; const list = presetList; const p = v.startsWith('p') ? list[Number(v.slice(1))] : saved[Number(v.slice(1))]; if (p) setWf({ ...p, id: uid('wf') }) }}>
          <option value="">Presets…</option>
          {presetList.map((p, i) => <option key={p.name} value={'p' + i}>{p.name}</option>)}
          {saved.map((p, i) => <option key={'s' + i} value={'s' + i}>💾 {p.name}</option>)}
        </select>
        <button className={btn} onClick={saveNamed} title="Save"><Save size={16} /></button>
        <button className={btn} onClick={exportJson} title="Export JSON"><Download size={16} /></button>
        <button className={btn} onClick={() => fileRef.current?.click()} title="Import JSON"><Upload size={16} /></button>
        <button className={btn} onClick={() => setWf({ id: uid('wf'), name: 'Untitled', nodes: [], edges: [] })} title="Clear"><Trash2 size={16} /></button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = '' }} />
      </div>
      <div className="relative min-h-0 flex-1" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }} onDrop={onDrop}>
        <ReactFlow nodes={wf.nodes} edges={wf.edges} nodeTypes={nodeTypes} fitView
          onNodesChange={(ch) => setWf((w) => ({ ...w, nodes: ch.applyTo(w.nodes) }))}
          onEdgesChange={(ch) => setWf((w) => ({ ...w, edges: ch.applyTo(w.edges) }))}
          onConnect={(c: Connection) => setWf((w) => ({ ...w, edges: addEdge({ ...c, id: uid('e') }, w.edges) }))}
          onNodeClick={(_, n) => setSelectedId(n.id)} onPaneClick={() => setSelectedId(null)}
          deleteKeyCode={['Backspace', 'Delete']} panOnDrag zoomOnPinch>
          <Background /><Controls showInteractive={false} />
        </ReactFlow>
        {selected && (
          <div className="absolute inset-x-0 bottom-0 z-20 max-h-[70%] overflow-auto rounded-t-2xl border-t bg-white p-3 shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-72 md:rounded-none md:border-l">
            {inspector}
          </div>
        )}
      </div>
    </div>
  )

  const pagePanel = (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Target:</span>
        <select className="touch-target rounded border px-2" value={mode} onChange={(e) => setMode(e.target.value as TargetMode)}>
          <option value="sandbox">Sandbox (#sandbox-root)</option>
          <option value="host">Host DOM (document)</option>
        </select>
        <button className={btn} onClick={() => setBlocker(!blocker)}>Blocker: {blocker ? 'ON' : 'OFF'}</button>
        <button className={`${btn} bg-emerald-600 text-white`} onClick={() => run()}><Play size={16} /> Run</button>
      </div>
      <div className="min-h-0 flex-1"><Sandbox page={page} setPage={setPage} /></div>
      <details className="text-xs"><summary className="cursor-pointer">Bookmarklet / loader for other pages</summary>
        <div className="flex gap-1"><textarea readOnly className="w-full rounded border p-1 font-mono text-[10px]" rows={3} value={bookmarklet} />
          <button className={btn} onClick={() => navigator.clipboard?.writeText(bookmarklet)}><Copy size={14} /></button></div>
        <p className="text-slate-500">Drag to bookmarks. On any page it opens this app in a side panel targeting that page's DOM (same-origin/CORS permitting; host pages may block iframes).</p>
      </details>
    </div>
  )

  const aiPanel = (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {commandBar}
      <div className="flex items-center justify-between text-xs text-slate-600">
        <span>Primary: <b>{settings.primary}</b> · Fallback: <b>{settings.fallback}</b> · offline parser always available</span>
        <button className={btn} onClick={() => setSettingsOpen(true)}><SettingsIcon size={16} /> Settings</button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto rounded border bg-slate-50 p-2 text-sm">
        {chat.length === 0 && <p className="text-slate-500">Try: "tap next and kill the ad blocker", "add a wait node", "run", "load search preset".</p>}
        {chat.map((m, i) => <div key={i} className={`whitespace-pre-wrap rounded p-2 ${m.who === 'you' ? 'bg-blue-100' : 'bg-white border'}`}><b className="text-xs">{m.who}:</b> {m.text}</div>)}
        {thinking && <div className="text-xs text-slate-500">Thinking…</div>}
      </div>
      <details className="text-xs"><summary>Variables</summary><pre className="max-h-32 overflow-auto rounded bg-slate-100 p-1">{JSON.stringify({ ...vars, screenshot: vars.screenshot ? '[png data url]' : undefined }, null, 1)}</pre></details>
    </div>
  )

  return (
    <div data-ab-ui className="flex h-full flex-col bg-white text-slate-900">
      <header data-ab-ui className="flex items-center gap-2 border-b px-3 py-2">
        <WfIcon size={20} className="text-indigo-600" />
        <h1 className="font-bold">Agentic Browser</h1>
        <span className={`rounded-full px-2 py-0.5 text-[11px] text-white ${blocker ? 'bg-emerald-500' : 'bg-slate-400'}`}>Blocker {blocker ? 'ON' : 'OFF'}</span>
        <div className="ml-auto hidden items-center gap-1 md:flex">
          <button className={`${btn} bg-emerald-600 text-white`} onClick={() => run()}><Play size={16} /> Run</button>
          <button className={btn} onClick={() => setSettingsOpen(true)}><SettingsIcon size={16} /></button>
        </div>
        <button className={`${btn} ml-auto md:hidden`} onClick={() => setSettingsOpen(true)}><SettingsIcon size={16} /></button>
      </header>

      {/* Desktop split */}
      {isDesktop && <div className="grid min-h-0 flex-1 grid-cols-[180px_1fr_minmax(320px,38%)]">
        <aside className="overflow-auto border-r bg-slate-50 p-2"><div className="mb-1 text-xs font-semibold text-slate-500">NODES (drag or click)</div>{palette}</aside>
        <main className="min-h-0 border-r">{canvasPanel}</main>
        <section className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-[3] border-b">{pagePanel}</div>
          <div className="min-h-0 flex-[2] border-b">{aiPanel}</div>
          <div className="min-h-0 flex-[2]"><ToolsLogs logs={logs} tick={mcpTick} refresh={() => setMcpTick((t) => t + 1)} /></div>
        </section>
      </div>}

      {/* Mobile tabs */}
      {!isDesktop && <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          {tab === 'canvas' && canvasPanel}
          <div className={tab === 'page' ? 'h-full' : 'pointer-events-none fixed left-[-2000px] top-0 h-[760px] w-[390px]'} aria-hidden={tab !== 'page'}>{pagePanel}</div>
          {tab === 'ai' && aiPanel}
          {tab === 'tools' && <ToolsLogs logs={logs} tick={mcpTick} refresh={() => setMcpTick((t) => t + 1)} />}
        </div>
        <nav className="grid grid-cols-4 border-t bg-white pb-[env(safe-area-inset-bottom)]">
          {([['canvas', 'Canvas', WfIcon], ['page', 'Live Page', Globe], ['ai', 'AI Brain', Sparkles], ['tools', 'MCP & Logs', Wrench]] as const).map(([id, label, Icon]) => (
            <button key={id} onClick={() => setTab(id)} className={`flex min-h-[52px] flex-col items-center justify-center text-[11px] ${tab === id ? 'text-indigo-600' : 'text-slate-500'}`}><Icon size={20} />{label}</button>
          ))}
        </nav>
      </div>}

      {paletteOpen && (
        <div data-ab-ui className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setPaletteOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 max-h-[75%] overflow-auto rounded-t-2xl bg-white p-3" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-between"><b>Add Node</b><button className={btn} onClick={() => setPaletteOpen(false)}><X size={16} /></button></div>
            {palette}
          </div>
        </div>
      )}
      {settingsOpen && <SettingsModal s={settings} onClose={() => setSettingsOpen(false)} onSave={(s) => { setSettings(s); saveSettings(s); setSettingsOpen(false) }} />}
    </div>
  )
}

interface SpeechRec { lang: string; interimResults: boolean; start(): void; onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null }


function SettingsModal({ s, onClose, onSave }: { s: AISettings; onClose: () => void; onSave: (s: AISettings) => void }) {
  const [d, setD] = useState(s)
  const [test, setTest] = useState('')
  const f = (k: keyof AISettings, v: string) => setD({ ...d, [k]: v })
  const inp = 'mt-1 w-full rounded border px-2 py-2 text-sm'
  const providers: Provider[] = ['ollama', 'openai', 'anthropic']
  return (
    <div data-ab-ui className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <div className="max-h-[90%] w-full max-w-lg overflow-auto rounded-t-2xl bg-white p-4 md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex justify-between"><b>AI Brain Settings</b><button onClick={onClose}><X size={18} /></button></div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label>Primary<select className={inp} value={d.primary} onChange={(e) => f('primary', e.target.value)}>{providers.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>Fallback<select className={inp} value={d.fallback} onChange={(e) => f('fallback', e.target.value)}><option>none</option>{providers.map((p) => <option key={p}>{p}</option>)}</select></label>
        </div>
        <h3 className="mt-3 text-sm font-semibold">Ollama (local, default)</h3>
        <label className="text-xs">URL<input className={inp} value={d.ollamaUrl} onChange={(e) => f('ollamaUrl', e.target.value)} /></label>
        <label className="text-xs">Model
          <input className={inp} value={d.ollamaModel} onChange={(e) => f('ollamaModel', e.target.value)} list="ollama-models" />
          <datalist id="ollama-models"><option value="qwen2.5:0.5b" /><option value="llama3.2:1b" /><option value="smollm2:360m" /></datalist>
        </label>
        <div className="mt-1 flex gap-1">{['qwen2.5:0.5b', 'llama3.2:1b', 'smollm2:360m'].map((m) => <button key={m} className="rounded border px-2 py-1 text-xs" onClick={() => f('ollamaModel', m)}>{m}</button>)}</div>
        <p className="mt-1 text-[11px] text-slate-500">Allow browser access to Ollama: start it with <code>OLLAMA_ORIGINS=*</code> (e.g. <code>OLLAMA_ORIGINS=* ollama serve</code>). Pull a model with <code>ollama pull qwen2.5:0.5b</code>.</p>
        <h3 className="mt-3 text-sm font-semibold">OpenAI-compatible API</h3>
        <label className="text-xs">Base URL<input className={inp} value={d.openaiBase} onChange={(e) => f('openaiBase', e.target.value)} /></label>
        <label className="text-xs">Model<input className={inp} value={d.openaiModel} onChange={(e) => f('openaiModel', e.target.value)} /></label>
        <label className="text-xs">API key<input className={inp} type="password" value={d.openaiKey} onChange={(e) => f('openaiKey', e.target.value)} /></label>
        <h3 className="mt-3 text-sm font-semibold">Anthropic API</h3>
        <label className="text-xs">Model<input className={inp} value={d.anthropicModel} onChange={(e) => f('anthropicModel', e.target.value)} /></label>
        <label className="text-xs">API key<input className={inp} type="password" value={d.anthropicKey} onChange={(e) => f('anthropicKey', e.target.value)} /></label>
        <p className="mt-1 text-[11px] text-slate-500">Keys are stored only in this browser's localStorage. If no provider responds, the built-in offline intent parser is used.</p>
        <div className="mt-3 flex gap-2">
          <button className="touch-target rounded border px-3 py-2 text-sm" onClick={async () => { setTest('Testing…'); const r = await complete(d, 'Reply with JSON {"ok":true}', 'ping'); setTest(r ? `✅ ${r.provider}: ${r.text.slice(0, 80)}` : '❌ No provider reachable — offline parser will be used') }}>Test connection</button>
          <button className="touch-target ml-auto rounded bg-indigo-600 px-4 py-2 text-sm text-white" onClick={() => onSave(d)}>Save</button>
        </div>
        {test && <p className="mt-1 text-xs">{test}</p>}
      </div>
    </div>
  )
}

function ToolsLogs({ logs, tick, refresh }: { logs: LogEntry[]; tick: number; refresh: () => void }) {
  const [tool, setTool] = useState('dom_query')
  const [args, setArgs] = useState('{"selector":"button"}')
  const [out, setOut] = useState('')
  const [srv, setSrv] = useState({ name: '', url: '', kind: 'mcp' as 'mcp' | 'webhook' })
  const tools = listTools()
  void tick
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => { listRef.current?.scrollTo({ top: 1e9 }) }, [logs])
  const btn = 'touch-target inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm'
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-auto p-2 text-sm">
      <details open>
        <summary className="cursor-pointer font-semibold">Run log ({logs.length})</summary>
        <div ref={listRef} className="max-h-48 space-y-1 overflow-auto">
          {logs.map((l) => (
            <div key={l.id} className={`rounded border-l-4 bg-slate-50 px-2 py-1 text-xs ${l.status === 'error' ? 'border-rose-500' : l.status === 'success' ? 'border-emerald-500' : 'border-slate-300'}`}>
              <b>{l.label}</b>{l.ms != null ? ` · ${l.ms} ms` : ''} — {l.message}
              {l.image && <a href={l.image} download="screenshot.png"><img src={l.image} alt="screenshot" className="mt-1 max-h-40 rounded border" /></a>}
            </div>
          ))}
        </div>
      </details>
      <details open>
        <summary className="cursor-pointer font-semibold">MCP Tool Registry ({tools.length})</summary>
        <ul className="my-1 space-y-1 text-xs">{tools.map((t) => <li key={t.name}><button className="text-left" onClick={() => setTool(t.name)}><code className="font-semibold">{t.name}</code> <span className="text-slate-500">[{t.source}] {t.description}</span></button></li>)}</ul>
        <div className="flex gap-1">
          <select className="rounded border px-1 text-xs" value={tool} onChange={(e) => setTool(e.target.value)}>{tools.map((t) => <option key={t.name}>{t.name}</option>)}</select>
          <input className="min-w-0 flex-1 rounded border px-2 py-1 font-mono text-xs" value={args} onChange={(e) => setArgs(e.target.value)} />
          <button className={btn} onClick={async () => { try { setOut(JSON.stringify(await callTool(tool, JSON.parse(args || '{}')), null, 1)) } catch (e) { setOut('Error: ' + String(e)) } }}>Test</button>
        </div>
        {out && <pre className="mt-1 max-h-32 overflow-auto rounded bg-slate-100 p-1 text-[11px]">{out}</pre>}
        <div className="mt-2 text-xs font-semibold">Add external MCP server / webhook</div>
        <div className="flex flex-wrap gap-1">
          <input className="w-24 rounded border px-2 py-1 text-xs" placeholder="name" value={srv.name} onChange={(e) => setSrv({ ...srv, name: e.target.value })} />
          <input className="min-w-0 flex-1 rounded border px-2 py-1 text-xs" placeholder="https://…/mcp" value={srv.url} onChange={(e) => setSrv({ ...srv, url: e.target.value })} />
          <select className="rounded border text-xs" value={srv.kind} onChange={(e) => setSrv({ ...srv, kind: e.target.value as 'mcp' | 'webhook' })}><option value="mcp">MCP HTTP</option><option value="webhook">REST webhook</option></select>
          <button className={btn} onClick={async () => { try { setOut(await addServer(srv)) } catch (e) { setOut('Error: ' + String(e)) } refresh() }}>Add</button>
        </div>
        <ul className="text-xs">{listServers().map((s) => <li key={s.id}>{s.name} ({s.kind}) {s.url} <button className="text-rose-600" onClick={() => { removeServer(s.id); refresh() }}>remove</button></li>)}</ul>
      </details>
    </div>
  )
}

export default function App() {
  return <ReactFlowProvider><AppInner /></ReactFlowProvider>
}

