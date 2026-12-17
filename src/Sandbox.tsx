import { useEffect, useState } from 'react'
import { isBlockerEnabled, onBlockerChange } from './lib/blocker'

const ARTICLES = [
  { title: 'RopeCart: delivery on a rope', body: 'RopeCart is a rope-based delivery concept that moves small parcels between floors and buildings using a guided rope line. It aims to cut last-mile delivery time in dense neighbourhoods.' },
  { title: 'How the rope line works', body: 'A motorised carriage rides along a tensioned rope. Parcels are loaded at a station, the carriage travels to the destination station, and the parcel is released into a locker.' },
  { title: 'What comes next', body: 'Next steps include pilot deployments, safety testing and a mobile app for residents to track their parcels in real time.' },
]
const ITEMS = ['RopeCart station', 'Rope tension guide', 'Parcel locker', 'Delivery app', 'Motorised carriage']

export default function Sandbox({ page, setPage }: { page: string; setPage: (p: string) => void }) {
  const [idx, setIdx] = useState(0)
  const [overlay, setOverlay] = useState(false)
  const [blocker, setBlocker] = useState(isBlockerEnabled())
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<string[] | null>(null)
  const [comment, setComment] = useState('')
  const [comments, setComments] = useState<string[]>([])

  useEffect(() => onBlockerChange(setBlocker), [])
  useEffect(() => {
    const nav = (e: Event) => { const p = String((e as CustomEvent).detail || 'home'); setPage(['home', 'article', 'about'].includes(p) ? p : 'home'); setOverlay(false) }
    window.addEventListener('ab:navigate', nav)
    return () => window.removeEventListener('ab:navigate', nav)
  }, [setPage])

  const next = () => { setIdx((i) => (i + 1) % ARTICLES.length); setOverlay(true) }
  const search = () => setResults(ITEMS.filter((i) => i.toLowerCase().includes(query.toLowerCase())))
  const post = () => { if (comment.trim()) { setComments((c) => [...c, comment.trim()]); setComment('') } }
  const a = ARTICLES[idx]

  return (
    <div id="sandbox-root" data-page={page} className="relative mx-auto flex h-full w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-300 bg-white text-slate-800 shadow">
      <div className="flex items-center justify-between bg-slate-900 px-3 py-2 text-white">
        <span className="font-semibold">📰 Reader</span>
        <nav className="flex gap-1 text-xs">
          {['home', 'article', 'about'].map((p) => (
            <button key={p} onClick={() => { setPage(p); setOverlay(false) }} className={`rounded px-2 py-1 ${page === p ? 'bg-white text-slate-900' : 'bg-slate-700'}`}>{p}</button>
          ))}
        </nav>
        <span id="blocker-badge" data-blocker={blocker ? 'on' : 'off'} className={`rounded-full px-2 py-0.5 text-[11px] ${blocker ? 'bg-emerald-500' : 'bg-rose-500'}`}>
          Blocker {blocker ? 'ON' : 'OFF'}
        </span>
      </div>
      <div className="flex-1 overflow-auto p-4">
        {page === 'home' && (
          <div className="space-y-3">
            <h2 className="text-lg font-bold">Welcome to the Reader</h2>
            <div className="flex gap-2">
              <input id="search-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search articles" className="flex-1 rounded border px-2 py-2" />
              <button id="search-btn" onClick={search} className="rounded bg-blue-600 px-3 py-2 text-white">Search</button>
            </div>
            {results && (
              <ul id="search-results" className="space-y-1">
                {results.length ? results.map((r) => <li key={r} className="search-result rounded bg-slate-100 px-2 py-1">{r}</li>) : <li className="text-sm text-slate-500">No results</li>}
              </ul>
            )}
            <button onClick={() => setPage('article')} className="w-full rounded bg-slate-800 px-3 py-2 text-white">Open featured article</button>
          </div>
        )}
        {page === 'article' && (
          <article className="space-y-3">
            <p className="text-xs text-slate-500">Page {idx + 1} of {ARTICLES.length}</p>
            <h2 className="article-title text-lg font-bold">{a.title}</h2>
            <p className="article-body leading-relaxed">{a.body}</p>
            <div className="flex justify-between">
              <button id="prev-btn" onClick={() => setIdx((i) => (i - 1 + ARTICLES.length) % ARTICLES.length)} className="rounded border px-4 py-2">Previous</button>
              <button id="next-btn" onClick={next} className="rounded bg-blue-600 px-5 py-2 font-semibold text-white">Next</button>
            </div>
            <div className="border-t pt-3">
              <div className="flex gap-2">
                <input id="comment-input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a comment" className="flex-1 rounded border px-2 py-2" />
                <button id="comment-btn" onClick={post} className="rounded bg-emerald-600 px-3 py-2 text-white">Post</button>
              </div>
              <ul id="comments" className="mt-2 space-y-1 text-sm">{comments.map((c, i) => <li key={i} className="comment rounded bg-slate-100 px-2 py-1">{c}</li>)}</ul>
            </div>
          </article>
        )}
        {page === 'about' && <div className="about-body space-y-2"><h2 className="text-lg font-bold">About</h2><p>This sandbox is a live DOM target for workflows. No network needed.</p></div>}
        <div className="ad-banner mt-4 rounded border border-dashed border-amber-400 bg-amber-50 p-2 text-center text-xs text-amber-700">Sponsored banner ad</div>
      </div>
      {overlay && (
        <div className="adblock-overlay absolute inset-0 z-10 flex items-center justify-center bg-black/70 p-4" data-overlay="adblock">
          <div className="w-full rounded-xl bg-white p-5 text-center shadow-xl">
            <div className="text-3xl">🚫</div>
            <h3 className="mt-2 text-lg font-bold">Ad blocker detected!</h3>
            <p className="overlay-text mt-1 text-sm text-slate-600">Please disable your ad blocker to continue reading.</p>
            <button onClick={() => setOverlay(false)} className="mt-3 rounded bg-slate-200 px-3 py-2 text-sm">I disabled it</button>
          </div>
        </div>
      )}
    </div>
  )
}
