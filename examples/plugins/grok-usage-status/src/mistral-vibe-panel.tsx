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

type MistralWindow = { remainingPercent: number; resetsAt?: string }
type MistralSnapshot = {
  windows: { '5h'?: MistralWindow; month?: MistralWindow } | null
  stale: boolean
  lastError: string | null
}

const snapshot = atom<MistralSnapshot | null>(null)
const clock = atom(Date.now())

function isPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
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
  const minutes = totalMinutes % 60
  const hours = Math.floor((totalMinutes % 1440) / 60)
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
  quota: MistralWindow | undefined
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
    plugin.on('mistral.updated', (value) => set(snapshot, value)),
    {
      dispose: () => clearInterval(timer)
    }
  )
  void plugin
    .request('mistral.snapshot', {})
    .then((value) => set(snapshot, value))
    .catch((error) => {
      set(snapshot, {
        windows: null,
        stale: false,
        lastError: error instanceof Error ? error.message : String(error)
      })
    })
}

export default function MistralVibePanel() {
  const current = read(snapshot)
  const windows = current?.windows
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Mistral Vibe</Heading>
        {current?.stale ? <Badge tone="warning">Устарели</Badge> : null}
      </Row>
      <QuotaWindow label="≈5 ч · личный бюджет" quota={windows?.['5h']} now={read(clock)} />
      <QuotaWindow label="За месяц" quota={windows?.month} now={read(clock)} />
      {current?.lastError ? <Text tone="danger">{current.lastError}</Text> : null}
    </Stack>
  )
}
