import type { Workflow, WFNode, NodeKind, Config } from './types'
import { NODE_DEFS } from './defs'

let counter = 0
export const uid = (p = 'n') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`

export function makeNode(kind: NodeKind, x: number, y: number, config: Config = {}, label?: string): WFNode {
  const def = NODE_DEFS[kind]
  return { id: uid(), type: 'wf', position: { x, y }, data: { kind, label: label ?? def.title, config: { ...def.defaults, ...config }, status: 'idle' } }
}

function chain(name: string, specs: [NodeKind, Config, string?][]): Workflow {
  const nodes = specs.map(([k, c, l], i) => makeNode(k, 40 + i * 230, 80 + (i % 2) * 40, c, l))
  const edges = nodes.slice(1).map((n, i) => ({ id: uid('e'), source: nodes[i].id, target: n.id }))
  return { id: uid('wf'), name, nodes, edges }
}

export const FLAGSHIP_NAME = 'Tap Next & Disable Ad-Blocker Overlay'

export function presets(): Workflow[] {
  return [
    chain(FLAGSHIP_NAME, [
      ['trigger', { mode: 'manual' }],
      ['navigate', { target: 'article' }, 'Open Article'],
      ['click', { selector: '#next-btn', text: 'Next' }, 'Tap Next'],
      ['wait', { mode: 'selector', selector: '.adblock-overlay', timeout: '4000' }, 'Wait for Overlay'],
      ['toggleBlocker', { action: 'disable' }, 'Disable Ad-Blocker Overlay'],
      ['extractText', { selector: '.article-body', variable: 'extracted' }],
      ['screenshot', { selector: '' }],
    ]),
    chain('Search & Extract Results', [
      ['trigger', { mode: 'manual' }],
      ['navigate', { target: 'home' }],
      ['type', { selector: '#search-input', text: 'rope' }],
      ['click', { selector: '#search-btn' }, 'Tap Search'],
      ['wait', { mode: 'delay', ms: '300' }],
      ['extractText', { selector: '.search-result', variable: 'results', all: 'true' }],
    ]),
    chain('Comment If Overlay Gone', [
      ['trigger', { mode: 'manual' }],
      ['condition', { check: 'exists', selector: '.adblock-overlay' }, 'Overlay visible?'],
    ]),
  ].map((w, i) => (i === 2 ? withBranch(w) : w))
}

function withBranch(w: Workflow): Workflow {
  const cond = w.nodes[1]
  const yes = makeNode('toggleBlocker', 500, 0, { action: 'disable' }, 'Disable Overlay')
  const no = makeNode('type', 500, 200, { selector: '#comment-input', text: 'Great article!' }, 'Type Comment')
  const post = makeNode('click', 740, 200, { selector: '#comment-btn' }, 'Post Comment')
  w.nodes.push(yes, no, post)
  w.edges.push(
    { id: uid('e'), source: cond.id, target: yes.id, sourceHandle: 'true', label: 'if' },
    { id: uid('e'), source: cond.id, target: no.id, sourceHandle: 'false', label: 'else' },
    { id: uid('e'), source: no.id, target: post.id },
  )
  return w
}
