import { countdown, percent, validPercent } from './quota-status-format.mjs'

const DEFAULT_BASE_URL = 'http://10.66.20.2:7465'
const BASE_URL_SETTING = 'pacedBaseUrl'
const POLL_INTERVAL_MS = 60_000
const STALE_AFTER_MS = 7 * 60_000
const PROVIDERS = [
  {
    key: 'claude',
    label: 'CLAUDE',
    itemId: 'claude-usage-status',
    commandId: 'claude-usage-refresh'
  },
  { key: 'codex', label: 'CODEX', itemId: 'codex-usage-status', commandId: 'codex-usage-refresh' }
]
const OPENCODE_WINDOWS = [
  { key: '5h', label: '5 часов' },
  { key: 'week', fallbackKey: '7d', label: 'Неделя' },
  { key: 'month', label: 'Месяц' }
]

async function updateItem(orca, id, patch) {
  await orca.host.call('statusBar.update', { id, ...patch })
}

function getLimitsUrl(baseUrl) {
  const url = new URL(baseUrl)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Укажите базовый URL HTTP(S) без логина, пароля, query или hash.')
  }
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path}/v1/limits`
}

function renderWindow(window, now) {
  if (!window || !validPercent(window.remainingPercent)) {
    return '—'
  }
  const resetIn = typeof window.resetsAt === 'string' ? countdown(window.resetsAt, now) : null
  return `${percent(window.remainingPercent)}%${resetIn ? ` (сброс через ${resetIn})` : ''}`
}

async function render(orca, latest, lastSuccessAt, lastError, now = Date.now()) {
  await Promise.all(
    PROVIDERS.map(async (provider) => {
      const data = latest?.[provider.key]
      const windows = data && typeof data === 'object' ? data.windows : null
      const requestStale =
        lastError !== null && lastSuccessAt !== null && now - lastSuccessAt > STALE_AFTER_MS
      const fiveHour = windows && typeof windows === 'object' ? windows['5h'] : null
      const week = windows && typeof windows === 'object' ? windows['7d'] : null
      const sourceStale =
        latest?.stale === true ||
        data?.stale === true ||
        fiveHour?.stale === true ||
        week?.stale === true
      const stale = sourceStale || requestStale
      const valueText = `${provider.label} ${validPercent(fiveHour?.remainingPercent) ? `${percent(fiveHour.remainingPercent)}%` : '—'} ${validPercent(week?.remainingPercent) ? `${percent(week.remainingPercent)}%` : '—'}`
      const available = windows !== null && windows !== undefined
      const error = typeof data?.lastError === 'string' ? data.lastError : lastError
      const errorNote =
        (stale || lastSuccessAt === null) && typeof error === 'string'
          ? ` Последняя ошибка: ${error.slice(0, 140)}`
          : ''
      const windowNote = available
        ? `5 часов: ${renderWindow(fiveHour, now)}; 7 дней: ${renderWindow(week, now)}.`
        : 'Окна квоты пока недоступны.'

      await updateItem(orca, provider.itemId, {
        text: `${stale ? '~' : ''}${valueText}`,
        tone: stale ? 'warning' : 'neutral',
        tooltip: `${windowNote}${stale ? ' Данные устарели.' : ''}${errorNote}`
      })
    })
  )
  await renderMistral(orca, latest, lastSuccessAt, lastError, now)
  await renderOpenCode(orca, latest, lastSuccessAt, lastError, now)
}

function mistralSnapshot(latest, lastSuccessAt, lastError, now = Date.now()) {
  const data = latest?.mistral && typeof latest.mistral === 'object' ? latest.mistral : null
  const windows = data && typeof data.windows === 'object' ? data.windows : null
  const requestStale =
    lastError !== null && lastSuccessAt !== null && now - lastSuccessAt > STALE_AFTER_MS
  const stale =
    latest?.stale === true ||
    data?.stale === true ||
    windows?.['5h']?.stale === true ||
    windows?.month?.stale === true ||
    requestStale
  const error =
    (typeof data?.lastError === 'string' && data.lastError) ||
    (typeof latest?.lastError === 'string' && latest.lastError) ||
    lastError
  return { windows, stale, lastError: typeof error === 'string' ? error : null }
}

async function renderMistral(orca, latest, lastSuccessAt, lastError, now) {
  const {
    windows,
    stale,
    lastError: detail
  } = mistralSnapshot(latest, lastSuccessAt, lastError, now)
  const fiveHour = windows?.['5h']
  const month = windows?.month
  const fivePercent = validPercent(fiveHour?.remainingPercent)
    ? percent(fiveHour.remainingPercent)
    : null
  const monthPercent = validPercent(month?.remainingPercent)
    ? percent(month.remainingPercent)
    : null
  const windowText = (label, window, remaining) => {
    if (remaining === null) {
      return `${label}: Нет данных`
    }
    const resetIn = typeof window.resetsAt === 'string' ? countdown(window.resetsAt, now) : null
    return `${label}: ${remaining}%${resetIn ? ` (сброс через ${resetIn})` : ''}`
  }
  const text = `MISTRAL ${fivePercent === null ? '—' : `${fivePercent}%`} ${monthPercent === null ? '—' : `${monthPercent}%`}`
  const staleNote = stale ? ' Данные устарели.' : ''
  const errorNote = detail ? ` ${detail.slice(0, 140)}` : ''

  await updateItem(orca, 'mistral-vibe-status', {
    text: `${stale ? '~' : ''}${text}`,
    tone: stale ? 'warning' : 'neutral',
    tooltip: `${windowText('≈5 ч · личный бюджет', fiveHour, fivePercent)}; ${windowText('За месяц', month, monthPercent)}.${staleNote}${errorNote}`
  })
}

async function postMistral(orca, latest, lastSuccessAt, lastError) {
  await orca.panels.post('mistral.updated', mistralSnapshot(latest, lastSuccessAt, lastError))
}

function openCodeSnapshot(latest, lastSuccessAt, lastError, now = Date.now()) {
  const data = latest?.opencode && typeof latest.opencode === 'object' ? latest.opencode : null
  const windows = data && typeof data.windows === 'object' ? data.windows : null
  const stale =
    latest?.stale === true ||
    data?.stale === true ||
    OPENCODE_WINDOWS.some(({ key, fallbackKey }) => {
      const window = windows?.[key] ?? (fallbackKey ? windows?.[fallbackKey] : null)
      return window?.stale === true
    }) ||
    (lastError !== null && lastSuccessAt !== null && now - lastSuccessAt > STALE_AFTER_MS)
  const error =
    (typeof data?.lastError === 'string' && data.lastError) ||
    (typeof latest?.lastError === 'string' && latest.lastError) ||
    lastError
  return { windows, stale, lastError: typeof error === 'string' ? error : null }
}

async function renderOpenCode(orca, latest, lastSuccessAt, lastError, now) {
  const {
    windows,
    stale,
    lastError: detail
  } = openCodeSnapshot(latest, lastSuccessAt, lastError, now)
  const values = OPENCODE_WINDOWS.map(({ key, fallbackKey }) => {
    const window = windows?.[key] ?? (fallbackKey ? windows?.[fallbackKey] : null)
    return validPercent(window?.remainingPercent) ? percent(window.remainingPercent) : null
  })
  const text = `OPENCODE ${values.map((value) => (value === null ? '—' : `${value}%`)).join(' ')}`
  const tooltip = OPENCODE_WINDOWS.map(({ key, fallbackKey, label }) => {
    const window = windows?.[key] ?? (fallbackKey ? windows?.[fallbackKey] : null)
    const remaining = validPercent(window?.remainingPercent)
      ? `${percent(window.remainingPercent)}%`
      : 'Нет данных'
    const reset = typeof window?.resetsAt === 'string' ? countdown(window.resetsAt, now) : null
    return `${label}: ${remaining}${reset ? ` (сброс через ${reset})` : ''}`
  }).join('; ')
  await updateItem(orca, 'opencode-go-status', {
    text: `${stale ? '~' : ''}${text}`,
    tone: stale ? 'warning' : 'neutral',
    tooltip: `${tooltip}.${stale ? ' Данные устарели.' : ''}${detail ? ` ${detail.slice(0, 140)}` : ''}`
  })
}

async function postOpenCode(orca, latest, lastSuccessAt, lastError) {
  await orca.panels.post('opencode.updated', openCodeSnapshot(latest, lastSuccessAt, lastError))
}

export function activateProviderLimits(orca) {
  let latest = null
  let lastSuccessAt = null
  let lastError = null
  let stopped = false
  const refresh = async () => {
    try {
      const configuredUrl = await orca.settings.get(BASE_URL_SETTING)
      const baseUrl = typeof configuredUrl === 'string' ? configuredUrl.trim() : DEFAULT_BASE_URL
      const endpoint = getLimitsUrl(baseUrl)
      const response = await fetch(endpoint, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5_000)
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const value = await response.json()
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        (!Object.hasOwn(value, 'claude') &&
          !Object.hasOwn(value, 'codex') &&
          !Object.hasOwn(value, 'mistral') &&
          !Object.hasOwn(value, 'opencode'))
      ) {
        throw new Error('Сервер вернул лимиты Claude/Codex/Mistral/OpenCode в неизвестном формате.')
      }
      latest = value
      lastSuccessAt = Date.now()
      lastError = null
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      orca.log(`Не удалось обновить лимиты Claude/Codex/Mistral/OpenCode: ${lastError}`)
    }
    await render(orca, latest, lastSuccessAt, lastError)
    await postMistral(orca, latest, lastSuccessAt, lastError)
    await postOpenCode(orca, latest, lastSuccessAt, lastError)
  }

  const refreshForBaseUrlChange = orca.settings.onDidChange(async ({ key }) => {
    if (key === BASE_URL_SETTING) {
      await refresh()
    }
  })

  orca.panels.handle('mistral.snapshot', async () => {
    if (latest === null) {
      await refresh()
    }
    return mistralSnapshot(latest, lastSuccessAt, lastError)
  })

  orca.panels.handle('opencode.snapshot', async () => {
    if (latest === null) {
      await refresh()
    }
    return openCodeSnapshot(latest, lastSuccessAt, lastError)
  })

  orca.commands.register('mistral-usage-refresh', async () => {
    await refresh()
    return 'Лимиты Mistral обновлены.'
  })
  orca.commands.register('opencode-usage-refresh', async () => {
    await refresh()
    return 'Лимиты OpenCode Go обновлены.'
  })

  for (const provider of PROVIDERS) {
    orca.commands.register(provider.commandId, async () => {
      await refresh()
      return `Лимиты ${provider.label} обновлены.`
    })
  }

  void refresh()
  const timer = setInterval(() => {
    if (!stopped) {
      void refresh()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    clearInterval(timer)
    refreshForBaseUrlChange.dispose()
  }
}
