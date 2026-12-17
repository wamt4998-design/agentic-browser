export const DEFAULT_OVERLAY_SELECTORS = [
  '.adblock-overlay', '.ad-overlay', '[data-overlay]', '[id*="adblock" i]', '[class*="adblock" i]',
  '[class*="paywall" i]', '.modal-backdrop', 'ins.adsbygoogle', '[id^="google_ads"]',
]

const STYLE_ID = 'ab-blocker-style'
let enabled = false
let extra: string[] = []
const listeners = new Set<(on: boolean) => void>()

export const isBlockerEnabled = () => enabled
export function onBlockerChange(fn: (on: boolean) => void) { listeners.add(fn); return () => { listeners.delete(fn) } }

function css(selectors: string[]) {
  const sel = selectors.join(',\n')
  return `${sel} { display: none !important; visibility: hidden !important; pointer-events: none !important; }
html.ab-blocker-on, body.ab-blocker-on { overflow: auto !important; position: static !important; }`
}

export function setBlocker(on: boolean, extraSelectors: string[] = []) {
  if (extraSelectors.length) extra = Array.from(new Set([...extra, ...extraSelectors]))
  enabled = on
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (on) {
    if (!style) { style = document.createElement('style'); style.id = STYLE_ID; document.head.appendChild(style) }
    style.textContent = css([...DEFAULT_OVERLAY_SELECTORS, ...extra])
    document.documentElement.classList.add('ab-blocker-on')
    document.body.classList.add('ab-blocker-on')
    document.body.style.overflow = ''
  } else {
    style?.remove()
    document.documentElement.classList.remove('ab-blocker-on')
    document.body.classList.remove('ab-blocker-on')
  }
  listeners.forEach((fn) => fn(on))
  return on
}

export function findOverlays(root: ParentNode): Element[] {
  const all = [...DEFAULT_OVERLAY_SELECTORS, ...extra]
  const out = new Set<Element>()
  for (const s of all) {
    try { root.querySelectorAll(s).forEach((e) => out.add(e)) } catch { /* bad selector */ }
  }
  return [...out].filter((e) => {
    const r = (e as HTMLElement).getBoundingClientRect?.()
    return !r || (r.width > 0 && r.height > 0) || enabled
  })
}
