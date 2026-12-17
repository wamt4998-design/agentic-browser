import type { NodeKind, Config } from './types'

export interface Field { key: string; label: string; type?: 'text' | 'textarea' | 'select' | 'number'; options?: string[]; placeholder?: string }

export interface NodeDef { kind: NodeKind; title: string; color: string; defaults: Config; fields: Field[]; description: string }

export const NODE_DEFS: Record<NodeKind, NodeDef> = {
  trigger: { kind: 'trigger', title: 'Trigger', color: '#16a34a', description: 'Starts the workflow', defaults: { mode: 'manual', selector: '' },
    fields: [{ key: 'mode', label: 'Mode', type: 'select', options: ['manual', 'domEvent', 'ai'] }, { key: 'selector', label: 'DOM event selector (domEvent mode)' }] },
  click: { kind: 'click', title: 'Click / Tap', color: '#2563eb', description: 'Click an element by selector or text', defaults: { selector: '', text: '' },
    fields: [{ key: 'selector', label: 'CSS selector', placeholder: '#next-btn' }, { key: 'text', label: 'Or visible text', placeholder: 'Next' }] },
  type: { kind: 'type', title: 'Type Text', color: '#7c3aed', description: 'Type into input/textarea', defaults: { selector: '', text: '', clear: 'true' },
    fields: [{ key: 'selector', label: 'CSS selector' }, { key: 'text', label: 'Text ({{vars.x}} ok)' }, { key: 'clear', label: 'Clear first', type: 'select', options: ['true', 'false'] }] },
  navigate: { kind: 'navigate', title: 'Navigate', color: '#0891b2', description: 'Change sandbox page or location', defaults: { target: 'home' },
    fields: [{ key: 'target', label: 'Page (home/article/about) or URL / #hash' }] },
  wait: { kind: 'wait', title: 'Wait', color: '#ca8a04', description: 'Delay or wait for selector', defaults: { mode: 'selector', ms: '500', selector: '', timeout: '5000' },
    fields: [{ key: 'mode', label: 'Mode', type: 'select', options: ['delay', 'selector'] }, { key: 'ms', label: 'Delay (ms)', type: 'number' }, { key: 'selector', label: 'Selector to wait for' }, { key: 'timeout', label: 'Timeout (ms)', type: 'number' }] },
  toggleBlocker: { kind: 'toggleBlocker', title: 'Toggle Blocker', color: '#dc2626', description: 'Enable/disable overlay killer', defaults: { action: 'disable', selectors: '' },
    fields: [{ key: 'action', label: 'Action', type: 'select', options: ['disable', 'enable', 'toggle'] }, { key: 'selectors', label: 'Extra overlay selectors (comma separated)' }] },
  extractText: { kind: 'extractText', title: 'Extract Text', color: '#0d9488', description: 'Read text into a variable', defaults: { selector: '', variable: 'extracted', all: 'false' },
    fields: [{ key: 'selector', label: 'CSS selector' }, { key: 'variable', label: 'Save to variable' }, { key: 'all', label: 'All matches', type: 'select', options: ['false', 'true'] }] },
  screenshot: { kind: 'screenshot', title: 'Screenshot', color: '#db2777', description: 'Capture target DOM as PNG', defaults: { selector: '' },
    fields: [{ key: 'selector', label: 'Selector (empty = whole target)' }] },
  condition: { kind: 'condition', title: 'Condition', color: '#ea580c', description: 'Branch if / else', defaults: { check: 'exists', selector: '', value: '' },
    fields: [{ key: 'check', label: 'Check', type: 'select', options: ['exists', 'notExists', 'textContains', 'varEquals', 'varContains'] }, { key: 'selector', label: 'Selector' }, { key: 'value', label: 'Value / variable name=value' }] },
  aiStep: { kind: 'aiStep', title: 'AI Step', color: '#4f46e5', description: 'Ask the AI brain mid-workflow', defaults: { prompt: 'Summarize the page', variable: 'ai' },
    fields: [{ key: 'prompt', label: 'Prompt ({{vars.x}} ok)', type: 'textarea' }, { key: 'variable', label: 'Save reply to variable' }] },
  mcpTool: { kind: 'mcpTool', title: 'MCP Tool', color: '#475569', description: 'Call a registered tool', defaults: { tool: 'dom_query', args: '{}', variable: 'tool' },
    fields: [{ key: 'tool', label: 'Tool name' }, { key: 'args', label: 'JSON arguments', type: 'textarea' }, { key: 'variable', label: 'Save result to variable' }] },
}

export const NODE_KINDS = Object.keys(NODE_DEFS) as NodeKind[]
