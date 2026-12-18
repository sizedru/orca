const QUOTA_URL =
  'https://aicode.clients6.google.com/$rpc/google.gca.aicode.v1alpha.JetskiRemoteAgentProxyService/GetUserQuotaSummary'
const NATIVE_HOST = 'com.orca.gemini_quota'
const ALARM_NAME = 'capture-gemini-quota'
const POLL_MINUTES = 5
chrome.webRequest.onBeforeSendHeaders.addListener(
  ({ requestHeaders, tabId, url }) => {
    if (tabId < 0 || !url.startsWith(QUOTA_URL)) {
      return
    }
    const headers = Object.fromEntries(
      (requestHeaders ?? [])
        .filter(({ name }) =>
          ['authorization', 'x-goog-api-key', 'x-goog-authuser'].includes(name.toLowerCase())
        )
        .map(({ name, value }) => [name.toLowerCase(), value])
    )
    if (headers.authorization && headers['x-goog-api-key']) {
      void chrome.storage.session.set({ [`authHeaders:${tabId}`]: headers })
    }
  },
  { urls: [QUOTA_URL] },
  ['requestHeaders']
)

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { delayInMinutes: 0.1, periodInMinutes: POLL_MINUTES })
})

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: POLL_MINUTES })
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void captureFromAntigravity()
  }
})

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'capture-now') {
    void captureFromAntigravity()
  }
})

async function captureFromAntigravity() {
  const tabs = await chrome.tabs.query({ url: 'https://antigravity.google.com/*' })
  let tab
  let headers
  for (const candidate of tabs) {
    const saved = await chrome.storage.session.get(`authHeaders:${candidate.id}`)
    if (saved[`authHeaders:${candidate.id}`]) {
      tab = candidate
      headers = saved[`authHeaders:${candidate.id}`]
      break
    }
  }

  if (tab?.id === undefined) {
    await setStatus({
      error: 'Open Antigravity and refresh its Models & Usage page once to authorize capture.'
    })
    return
  }

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async (url, requestHeaders) => {
        const response = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: {
            ...requestHeaders,
            'content-type': 'application/json+protobuf',
            'x-user-agent': 'grpc-web-javascript/0.1'
          },
          body: '[]'
        })
        if (!response.ok) {
          throw new Error(`Quota request failed (HTTP ${response.status})`)
        }
        return response.json()
      },
      args: [QUOTA_URL, headers]
    })
    const quota = extractGeminiQuota(result.result)
    if (!quota.weekly || !quota.fiveHour) {
      throw new Error('Gemini quota values were missing in the response.')
    }

    const snapshot = {
      provider: 'antigravity',
      account: 'gemini-models',
      fetchedAt: new Date().toISOString(),
      stale: false,
      weekly: quota.weekly,
      fiveHour: quota.fiveHour
    }
    await writeSnapshot(snapshot)
    await chrome.storage.local.set({ lastSnapshot: snapshot })
    await setStatus({ fetchedAt: snapshot.fetchedAt, error: null })
  } catch (error) {
    const previous = await chrome.storage.local.get('lastSnapshot')
    const staleSnapshot = previous.lastSnapshot
      ? {
          ...previous.lastSnapshot,
          stale: true,
          lastError: safeError(error),
          checkedAt: new Date().toISOString()
        }
      : null
    if (staleSnapshot) {
      try {
        await writeSnapshot(staleSnapshot)
        await chrome.storage.local.set({ lastSnapshot: staleSnapshot })
      } catch {}
    }
    await setStatus({ error: safeError(error) })
  }
}

function extractGeminiQuota(response) {
  const found = new Map()
  const visit = (value) => {
    if (!Array.isArray(value)) {
      return
    }
    if (typeof value[0] === 'string' && ['gemini-weekly', 'gemini-5h'].includes(value[0])) {
      const resetTimestamp = Array.isArray(value[5]) ? Number(value[5][0]) : null
      found.set(value[0], {
        label: value[1],
        period: value[2],
        remainingPercent: Math.round(Number(value[3]) * 100),
        resetsAt: Number.isFinite(resetTimestamp)
          ? new Date(resetTimestamp * 1000).toISOString()
          : null,
        message: typeof value[6] === 'string' ? value[6] : null
      })
      return
    }
    for (const child of value) {
      visit(child)
    }
  }
  visit(response)
  return { weekly: found.get('gemini-weekly'), fiveHour: found.get('gemini-5h') }
}

async function writeSnapshot(snapshot) {
  let result
  try {
    result = await chrome.runtime.sendNativeMessage(NATIVE_HOST, snapshot)
  } catch {
    throw new Error('Native host is not registered. Run install-native-host.py once.')
  }
  if (!result?.ok) {
    throw new Error(result?.error ?? 'Could not write the Gemini quota file.')
  }
}

function safeError(error) {
  return error instanceof Error ? error.message.slice(0, 240) : 'Quota capture failed.'
}

async function setStatus(status) {
  await chrome.storage.local.set({ status })
}
