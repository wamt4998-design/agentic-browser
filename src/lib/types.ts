import type { Node, Edge } from '@xyflow/react'

export type NodeKind =
  | 'trigger' | 'click' | 'type' | 'navigate' | 'wait' | 'toggleBlocker'
  | 'extractText' | 'screenshot' | 'condition' | 'aiStep' | 'mcpTool'

export type RunStatus = 'idle' | 'running' | 'success' | 'error' | 'skipped'
export type TargetMode = 'sandbox' | 'host'
export type Config = Record<string, string>

export interface WFData extends Record<string, unknown> {
  kind: NodeKind
  label: string
  config: Config
  status?: RunStatus
}

export type WFNode = Node<WFData>
export type WFEdge = Edge

export interface Workflow {
  id: string
  name: string
  nodes: WFNode[]
  edges: WFEdge[]
}

export interface LogEntry {
  id: string
  nodeId?: string
  label: string
  status: RunStatus | 'info'
  ms?: number
  message: string
  image?: string
  at: number
}

export type Vars = Record<string, unknown>
