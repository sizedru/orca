export function isUsageRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type NormalizedTurnTokens = {
  freshInput: number
  output: number
  cacheRead: number
  cacheWrite: number
  thought: number
  totalTokens: number
}

function readTokenInt(record: Record<string, unknown>, keys: readonly string[]): number {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return Math.floor(value)
    }
  }
  return 0
}

const INPUT_KEYS = ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens'] as const
const OUTPUT_KEYS = [
  'outputTokens',
  'output_tokens',
  'completionTokens',
  'completion_tokens'
] as const
const CACHE_READ_KEYS = [
  'cachedReadTokens',
  'cachedInputTokens',
  'cacheReadInputTokens',
  'cacheReadTokens',
  'cached_read_tokens',
  'cached_input_tokens',
  'cache_read_input_tokens',
  'cache_read_tokens',
  'cached_tokens',
  'cachedTokens'
] as const
const CACHE_WRITE_KEYS = [
  'cachedWriteTokens',
  'cacheCreationTokens',
  'cacheCreationInputTokens',
  'cacheWriteInputTokens',
  'cacheWriteTokens',
  'cached_write_tokens',
  'cache_creation_tokens',
  'cache_creation_input_tokens',
  'cache_write_tokens'
] as const
const THOUGHT_KEYS = [
  'thoughtTokens',
  'reasoningTokens',
  'reasoningOutputTokens',
  'thinkingTokens',
  'thought_tokens',
  'reasoning_tokens',
  'reasoning_output_tokens'
] as const
const TOTAL_KEYS = ['totalTokens', 'total_tokens'] as const

export function normalizeTurnTokenUsage(
  raw: unknown,
  options?: { inputIncludesCache?: boolean }
): NormalizedTurnTokens | null {
  if (!isUsageRecord(raw)) {
    return null
  }
  const rawInput = readTokenInt(raw, INPUT_KEYS)
  const rawOutput = readTokenInt(raw, OUTPUT_KEYS)
  const cachedRead = readTokenInt(raw, CACHE_READ_KEYS)
  const cachedWrite = readTokenInt(raw, CACHE_WRITE_KEYS)
  const thought = readTokenInt(raw, THOUGHT_KEYS)
  const total = readTokenInt(raw, TOTAL_KEYS)
  const cachedTotal = cachedRead + cachedWrite

  if (rawInput + rawOutput + cachedTotal + thought + total === 0) {
    return null
  }

  const output =
    thought > 0 &&
    total > 0 &&
    (rawInput + rawOutput + thought === total ||
      rawInput + cachedTotal + rawOutput + thought === total)
      ? rawOutput + thought
      : rawOutput

  const freshInput =
    cachedTotal > 0 &&
    rawInput >= cachedTotal &&
    ((total > 0 && rawInput + output === total) || options?.inputIncludesCache === true)
      ? rawInput - cachedTotal
      : rawInput

  const totalTokens = freshInput + cachedRead + cachedWrite + output
  if (totalTokens <= 0) {
    return null
  }

  return {
    freshInput,
    output,
    cacheRead: cachedRead,
    cacheWrite: cachedWrite,
    thought,
    totalTokens
  }
}

export function sumNormalizedTurnTokens(
  items: readonly NormalizedTurnTokens[]
): NormalizedTurnTokens | null {
  if (items.length === 0) {
    return null
  }
  let freshInput = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let thought = 0
  for (const item of items) {
    freshInput += item.freshInput
    output += item.output
    cacheRead += item.cacheRead
    cacheWrite += item.cacheWrite
    thought += item.thought
  }
  const totalTokens = freshInput + cacheRead + cacheWrite + output
  return totalTokens > 0
    ? { freshInput, output, cacheRead, cacheWrite, thought, totalTokens }
    : null
}
