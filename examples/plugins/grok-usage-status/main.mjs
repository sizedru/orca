import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { countdown, percent, validPercent } from './quota-status-format.mjs'
import { activateProviderLimits } from './provider-limits-status.mjs'

const ENDPOINT = 'http://10.66.20.2:7465/v1/accounts/grok'
const GEMINI_FILE = join(homedir(), 'Downloads', 'Orca', 'gemini-quota.json')
const GROK_POLL_INTERVAL_MS = 60_000
const GEMINI_READ_INTERVAL_MS = 60_000
const GROK_STALE_AFTER_MS = 7 * 60_000
const GEMINI_STALE_AFTER_MS = 7 * 60_000
const STATUS_ITEM = 'grok-usage-status'
const GEMINI_STATUS_ITEM = 'gemini-usage-status'
const NO_DATA_STATUSES = new Set(['periodExpired', 'waitingForStart', 'unavailable'])

let latest = null
let lastError = null
let lastFreshAt = null
let lastDataAt = null
let stopped = false
let grokRefreshTimer = null
let geminiRefreshTimer = null
let stopProviderLimits = null

function isNoData(data) {
  return (
    NO_DATA_STATUSES.has(data.status) ||
    data.periodExpired === true ||
    data.waitingForStart === true ||
    data.unavailable === true
  )
}

function formatError() {
  return latest?.stale && lastError ? ` Последняя ошибка: ${lastError.slice(0, 140)}` : ''
}

async function setItem(orca, id, patch) {
  await orca.host.call('statusBar.update', { id, ...patch })
}

async function showNoData(orca, reason) {
  const detail = reason ? ` ${reason}` : ''
  await setItem(orca, STATUS_ITEM, {
    text: 'GROK — —',
    tone: 'neutral',
    tooltip: `Нет актуальных данных. Порядок: личный лимит на 5 часов, затем недельный пул.${detail}${formatError()}`
  })
}

async function render(orca, now = Date.now()) {
  if (!latest) {
    await showNoData(orca, 'Waiting for the first response.')
    return
  }

  const remaining = percent(100 - latest.barFillPercent)
  const weekRemaining = percent(latest.weekRemainingPercent)
  const resetIn = countdown(latest.resetsAt, now)
  const weekEndsIn = countdown(latest.periodEnd, now)
  const stale = latest.stale === true
  const overPace = latest.isOverPace === true
  const tone = stale || overPace ? 'warning' : 'neutral'
  const staleMark = stale ? '~' : ''
  const paceMark = overPace ? '!' : ''
  const staleNote = stale ? ' Данные устарели.' : ''
  const partialNote = latest.isPartialSlice === true ? ' Неполный слот.' : ''
  const overPaceNote = overPace ? ' Перерасход.' : ''
  const errorNote = formatError()

  await setItem(orca, STATUS_ITEM, {
    text: `${staleMark}GROK ${remaining}% ${weekRemaining}%${paceMark}`,
    tone,
    tooltip: `Слева направо: личный бюджет на 5 часов — ${remaining}% (сброс через ${resetIn ?? '—'}); недельный пул — ${weekRemaining}% (сброс через ${weekEndsIn ?? '—'}).${staleNote}${partialNote}${overPaceNote}${errorNote}`
  })
}

function parseResponse(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  if (isNoData(value)) {
    return {
      unavailable: true,
      status: typeof value.status === 'string' ? value.status : 'unavailable',
      lastError: typeof value.lastError === 'string' ? value.lastError : null
    }
  }
  if (!validPercent(value.barFillPercent) || !validPercent(value.weekRemainingPercent)) {
    return null
  }
  if (typeof value.resetsAt !== 'string' || typeof value.periodEnd !== 'string') {
    return null
  }
  if (
    !Number.isFinite(Date.parse(value.resetsAt)) ||
    !Number.isFinite(Date.parse(value.periodEnd))
  ) {
    return null
  }
  return value
}

async function refresh(orca) {
  try {
    const response = await fetch(ENDPOINT, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5_000)
    })
    if (response.status === 404) {
      latest = null
      lastError = null
      await showNoData(orca, 'Сервер ответил HTTP 404.')
      return
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    const parsed = parseResponse(await response.json())
    if (!parsed) {
      throw new Error('Сервер вернул данные Grok в неизвестном формате.')
    }
    if (parsed.unavailable) {
      latest = null
      lastError = typeof parsed.lastError === 'string' ? parsed.lastError : null
      await showNoData(orca, `Статус: ${parsed.status}.`)
      return
    }

    const now = Date.now()
    if (parsed.stale !== true) {
      lastFreshAt = now
    } else if (lastDataAt === null) {
      lastDataAt = now
    }
    lastDataAt = lastDataAt ?? now
    latest = {
      ...parsed,
      stale: parsed.stale === true && now - (lastFreshAt ?? lastDataAt) >= GROK_STALE_AFTER_MS
    }
    lastError = typeof parsed.lastError === 'string' ? parsed.lastError : null
    await render(orca)
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error)
    if (latest) {
      const lastKnownAt = lastFreshAt ?? lastDataAt ?? Date.now()
      latest = { ...latest, stale: Date.now() - lastKnownAt >= GROK_STALE_AFTER_MS }
      await render(orca)
    } else {
      await showNoData(orca, 'Не удалось получить актуальные данные.')
    }
    orca.log(`Не удалось обновить лимиты Grok: ${lastError}`)
  }
}

function parseGeminiSnapshot(value) {
  if (!value || typeof value !== 'object' || value.account !== 'gemini-models') {
    return null
  }
  const weekly = value.weekly
  const fiveHour = value.fiveHour
  if (!weekly || !fiveHour) {
    return null
  }
  if (!validPercent(weekly.remainingPercent) || !validPercent(fiveHour.remainingPercent)) {
    return null
  }
  if (typeof value.fetchedAt !== 'string' || !Number.isFinite(Date.parse(value.fetchedAt))) {
    return null
  }
  return {
    weekly,
    fiveHour,
    fetchedAt: value.fetchedAt,
    stale: Date.now() - Date.parse(value.fetchedAt) > GEMINI_STALE_AFTER_MS,
    lastError: value.lastError
  }
}

async function refreshGemini(orca) {
  try {
    const snapshot = parseGeminiSnapshot(JSON.parse(await readFile(GEMINI_FILE, 'utf8')))
    if (!snapshot) {
      throw new Error('Файл квот Gemini имеет неизвестный формат.')
    }

    const weekly = percent(snapshot.weekly.remainingPercent)
    const fiveHour = percent(snapshot.fiveHour.remainingPercent)
    const resetIn = countdown(snapshot.fiveHour.resetsAt, Date.now())
    const weekEndsIn = countdown(snapshot.weekly.resetsAt, Date.now())
    const stale = snapshot.stale
    const errorNote =
      stale && typeof snapshot.lastError === 'string'
        ? ` Последняя ошибка: ${snapshot.lastError.slice(0, 140)}`
        : ''
    await setItem(orca, GEMINI_STATUS_ITEM, {
      text: `${stale ? '~' : ''}GEMINI ${fiveHour}% ${weekly}%`,
      tone: stale ? 'warning' : 'neutral',
      tooltip: `Слева направо: лимит на 5 часов — ${fiveHour}% (сброс через ${resetIn ?? '—'}); недельный лимит — ${weekly}% (сброс через ${weekEndsIn ?? '—'}).${stale ? ' Данные устарели.' : ''}${errorNote}`
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await setItem(orca, GEMINI_STATUS_ITEM, {
      text: 'GEMINI — —',
      tone: 'neutral',
      tooltip: `Нет актуальных данных. Ожидается файл ${GEMINI_FILE}. ${message}`
    })
  }
}

async function refreshAll(orca) {
  await Promise.all([refresh(orca), refreshGemini(orca)])
}

export default function activate(orca) {
  orca.commands.register('grok-usage-refresh', async () => {
    await refresh(orca)
    return 'Лимиты Grok обновлены.'
  })
  orca.commands.register('gemini-usage-refresh', async () => {
    await refreshGemini(orca)
    return 'Лимиты Gemini обновлены.'
  })
  stopProviderLimits = activateProviderLimits(orca)

  void refreshAll(orca)
  grokRefreshTimer = setInterval(() => {
    if (!stopped) {
      void refresh(orca)
    }
  }, GROK_POLL_INTERVAL_MS)
  geminiRefreshTimer = setInterval(() => {
    if (!stopped) {
      void refreshGemini(orca)
    }
  }, GEMINI_READ_INTERVAL_MS)
}

export function deactivate() {
  stopped = true
  if (grokRefreshTimer) {
    clearInterval(grokRefreshTimer)
  }
  if (geminiRefreshTimer) {
    clearInterval(geminiRefreshTimer)
  }
  if (stopProviderLimits) {
    stopProviderLimits()
  }
  grokRefreshTimer = null
  geminiRefreshTimer = null
  stopProviderLimits = null
}
