export {}

type MistralWindow = { remainingPercent: number; resetsAt?: string }
type MistralSnapshot = {
  windows: { '5h'?: MistralWindow; month?: MistralWindow } | null
  stale: boolean
  lastError: string | null
}
type OpenCodeWindow = { remainingPercent: number; resetsAt?: string }
type OpenCodeSnapshot = {
  windows: {
    '5h'?: OpenCodeWindow
    week?: OpenCodeWindow
    '7d'?: OpenCodeWindow
    month?: OpenCodeWindow
  } | null
  stale: boolean
  lastError: string | null
}

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    'mistral.snapshot': { input: Record<string, never>; output: MistralSnapshot }
    'opencode.snapshot': { input: Record<string, never>; output: OpenCodeSnapshot }
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    'mistral.updated': MistralSnapshot
    'opencode.updated': OpenCodeSnapshot
  }
}
