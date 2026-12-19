import { basename } from 'node:path'
import {
  throwIfAiVaultScanCancelled,
  waitForAiVaultScan
} from '../../scan-lifecycle/ai-vault-scan-cancellation'
import { consumeCompleteJsonlLines } from '../../parsing/session-scanner-jsonl-reader'
import {
  MAX_SESSION_TRANSCRIPT_RECORD_BYTES,
  type SkippedTranscriptRecord
} from '../../transcripts/session-transcript-record-budget'
import { withoutByteOrderMark } from '../../../../shared/text/byte-order-mark'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { FileWithMtime, SessionAccumulator } from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  createAccumulator,
  finalizeSession,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import { arrayValue, asRecord } from '../../parsing/session-record-fields'
import { extractString } from '../../../../shared/text/trimmed-string'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { numberValue } from '../../parsing/session-scanner-token-values'

// Maki names an untitled session this until its first prompt gives it one.
const MAKI_DEFAULT_TITLE = 'New session'

export function makiSessionIdFromFilePath(filePath: string): string {
  return basename(filePath, '.jsonl')
}

function makiSecondsMs(value: unknown): number | null {
  const seconds = numberValue(value)
  return seconds > 0 ? seconds * 1000 : null
}

function blockTexts(content: unknown): string | null {
  const texts = arrayValue(content)
    .map((block) => asRecord(block))
    .filter((block) => block?.type === 'text')
    .map((block) => extractString(block?.text))
    .filter((text): text is string => Boolean(text))
  return texts.length > 0 ? texts.join('\n\n') : null
}

type MakiTitles = { meta: string | null }

function consumeMakiMessage(accumulator: SessionAccumulator, message: Record<string, unknown>) {
  const createdAt = numberValue(message.created_at)
  const at = createdAt > 0 ? createdAt : undefined
  if (at !== undefined) {
    updateTimeline(accumulator, at)
  }
  // Context updates are Maki's own notes to the model, not the person's words.
  if (message.kind !== undefined) {
    return
  }
  const role = message.role
  if (role !== 'user' && role !== 'assistant') {
    return
  }
  const text = blockTexts(message.content)
  if (!text) {
    return
  }
  accumulator.messageCount++
  if (role === 'user') {
    accumulator.title ??= normalizeTitleText(text)
  }
  addSessionContent(accumulator, role, text, at)
}

function consumeMakiRecord(accumulator: SessionAccumulator, line: string, titles: MakiTitles) {
  let record: Record<string, unknown> | null
  try {
    record = asRecord(JSON.parse(line))
  } catch {
    return
  }
  switch (record?.t) {
    case 'header': {
      accumulator.cwd ??= extractString(record.cwd)
      accumulator.model ??= extractString(record.model)
      const createdAt = makiSecondsMs(record.created_at)
      if (createdAt !== null) {
        updateTimeline(accumulator, createdAt)
      }
      break
    }
    case 'meta': {
      const title = extractString(record.title)
      if (title && title !== MAKI_DEFAULT_TITLE) {
        titles.meta = normalizeTitleText(title)
      }
      const updatedAt = makiSecondsMs(record.updated_at)
      if (updatedAt !== null) {
        updateTimeline(accumulator, updatedAt)
      }
      const usage = asRecord(record.token_usage)
      // Each meta line restates the session's running totals.
      accumulator.totalTokens =
        numberValue(usage?.input_tokens) +
        numberValue(usage?.output_tokens) +
        numberValue(usage?.cache_creation_input_tokens) +
        numberValue(usage?.cache_read_input_tokens)
      break
    }
    case 'msg': {
      const message = asRecord(record.d)
      if (message) {
        consumeMakiMessage(accumulator, message)
      }
      break
    }
    default:
      break
  }
}

function isOversizedLine(line: string): boolean {
  return (
    line.length * 3 > MAX_SESSION_TRANSCRIPT_RECORD_BYTES &&
    Buffer.byteLength(line, 'utf-8') > MAX_SESSION_TRANSCRIPT_RECORD_BYTES
  )
}

function createMakiParse(file: FileWithMtime, messages?: TranscriptMessageSink) {
  const accumulator = createAccumulator({
    agent: 'maki',
    file,
    sessionId: makiSessionIdFromFilePath(file.path),
    messages
  })
  const titles: MakiTitles = { meta: null }
  let stripLeadingBom = true
  const consumeLine = (rawLine: string): void => {
    const line = stripLeadingBom ? withoutByteOrderMark(rawLine) : rawLine
    stripLeadingBom = false
    if (line.trim() && !isOversizedLine(line)) {
      consumeMakiRecord(accumulator, line, titles)
    }
  }
  const finish = (platform: NodeJS.Platform): AiVaultSession | null => {
    // Maki's saved title wins: it may be one the person renamed the session to.
    if (titles.meta) {
      accumulator.title = titles.meta
    }
    return finalizeSession(accumulator, platform)
  }
  return { consumeLine, finish }
}

export async function parseMakiSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal,
  onSkippedRecords?: (records: SkippedTranscriptRecord[]) => void
): Promise<AiVaultSession | null> {
  const parse = createMakiParse(file, messages)
  const drain = messages?.drain?.bind(messages)
  const { trailingPartialLine, skippedRecords } = await consumeCompleteJsonlLines({
    path: file.path,
    start: 0,
    onLine: parse.consumeLine,
    drain,
    signal
  })
  if (skippedRecords.length > 0) {
    onSkippedRecords?.(skippedRecords)
  }
  if (trailingPartialLine) {
    parse.consumeLine(trailingPartialLine)
    if (drain) {
      await waitForAiVaultScan(drain(), signal)
    }
  }
  throwIfAiVaultScanCancelled(signal)
  return parse.finish(platform)
}
