import {
  atom,
  Badge,
  Heading,
  plugin,
  Progress,
  read,
  Row,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'

type QuotaWindow = { remainingPercent: number; resetsAt?: string }
type Snapshot = {
  windows: {
    '5h'?: QuotaWindow
    week?: QuotaWindow
    '7d'?: QuotaWindow
    month?: QuotaWindow
  } | null
  stale: boolean
  lastError: string | null
}

const WINDOW_DEFINITIONS = [
  { key: '5h', label: '5 часов' },
  { key: 'week', fallbackKey: '7d', label: 'Неделя' },
  { key: 'month', label: 'Месяц' }
] as const

const snapshot = atom<Snapshot | null>(null)
const clock = atom(Date.now())

function isPercent(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100
}

function resetCountdown(resetsAt: string | undefined, now: number): string | null {
  if (!resetsAt) {
    return null
  }
  const timestamp = Date.parse(resetsAt)
  if (!Number.isFinite(timestamp)) {
    return null
  }
  const totalMinutes = Math.max(0, Math.ceil((timestamp - now) / 60_000))
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return `${days}д ${hours}ч ${String(minutes).padStart(2, '0')}м`
  }
  return hours > 0 ? `${hours}ч ${String(minutes).padStart(2, '0')}м` : `${minutes}м`
}

function QuotaWindow({
  label,
  quota,
  now
}: {
  label: string
  quota: QuotaWindow | undefined
  now: number
}) {
  if (!quota || !isPercent(quota.remainingPercent)) {
    return (
      <Row justify="between">
        <Text>{label}</Text>
        <Text muted>Нет данных</Text>
      </Row>
    )
  }

  const reset = resetCountdown(quota.resetsAt, now)
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Text>{label}</Text>
        <Text weight="semibold">{Math.round(quota.remainingPercent)}%</Text>
      </Row>
      <Progress label={label} labelHidden value={quota.remainingPercent} />
      {reset ? (
        <Text muted size="xs">
          Сброс через {reset}
        </Text>
      ) : null}
    </Stack>
  )
}

export function setup(ctx: PanelContext): void {
  const timer = setInterval(() => set(clock, Date.now()), 30_000)
  ctx.subscriptions.push(
    plugin.on('opencode.updated', (value) => set(snapshot, value)),
    { dispose: () => clearInterval(timer) }
  )
  void plugin
    .request('opencode.snapshot', {})
    .then((value) => set(snapshot, value))
    .catch((error) => {
      set(snapshot, {
        windows: null,
        stale: false,
        lastError: error instanceof Error ? error.message : String(error)
      })
    })
}

export default function OpenCodeGoPanel() {
  const current = read(snapshot)
  const windows = current?.windows
  const now = read(clock)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>OpenCode Go</Heading>
        {current?.stale ? <Badge tone="warning">Устарели</Badge> : null}
      </Row>
      {WINDOW_DEFINITIONS.map(({ key, fallbackKey, label }) => (
        <QuotaWindow
          key={key}
          label={label}
          quota={windows?.[key] ?? (fallbackKey ? windows?.[fallbackKey] : undefined)}
          now={now}
        />
      ))}
      {current?.lastError ? <Text tone="danger">{current.lastError}</Text> : null}
    </Stack>
  )
}
