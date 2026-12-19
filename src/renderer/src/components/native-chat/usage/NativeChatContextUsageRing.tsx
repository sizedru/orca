import { useCallback, useEffect, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  contextUsageRingReadout,
  formatContextTokenCount,
  formatSessionCost,
  formatTurnCost,
  keyContextUsageRows,
  type NativeChatContextUsageSummary
} from '../../../../../shared/native-chat/native-chat-context-usage-summary'

const RING_SIZE = 16
const RING_STROKE = 2
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
/** Long enough that a pointer crossing the ring toward dictation doesn't flash the card. */
const HOVER_OPEN_DELAY_MS = 150
/** Long enough for the pointer to cross the gap between the ring and the card. */
const HOVER_CLOSE_DELAY_MS = 100

/** Card open state where only mouse hover waits, to open and to close; any explicit change drops a pending hover. */
function useContextCardOpen(): {
  open: boolean
  setOpen: (next: boolean) => void
  setOpenAfterHover: (next: boolean) => void
} {
  const [open, setOpenState] = useState(false)
  const cancelPendingHover = useRef<(() => void) | null>(null)
  const dropPendingHover = useCallback((): void => {
    cancelPendingHover.current?.()
    cancelPendingHover.current = null
  }, [])
  useEffect(() => dropPendingHover, [dropPendingHover])
  const setOpen = useCallback(
    (next: boolean): void => {
      dropPendingHover()
      setOpenState(next)
    },
    [dropPendingHover]
  )
  const setOpenAfterHover = useCallback(
    (next: boolean): void => {
      dropPendingHover()
      // The card isn't mounted yet, so its own Escape handling can't cancel a pending open.
      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          dropPendingHover()
        }
      }
      const timer = setTimeout(
        () => setOpen(next),
        next ? HOVER_OPEN_DELAY_MS : HOVER_CLOSE_DELAY_MS
      )
      document.addEventListener('keydown', onKeyDown, true)
      cancelPendingHover.current = () => {
        clearTimeout(timer)
        document.removeEventListener('keydown', onKeyDown, true)
      }
    },
    [dropPendingHover, setOpen]
  )
  return { open, setOpen, setOpenAfterHover }
}

/** Deferred rows sit outside the window, so they show tokens rather than a share of it. */
function ContextUsageRowList({
  rows,
  className
}: {
  rows: ReturnType<typeof keyContextUsageRows>
  className: string
}): React.JSX.Element {
  return (
    <ul className={cn('space-y-1 text-xs', className)}>
      {rows.map(({ key, row }) => (
        <li key={key} className="flex items-baseline justify-between gap-3">
          <span
            className={cn(
              'min-w-0 truncate',
              row.deferred ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {row.name}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {row.deferred ? formatContextTokenCount(row.tokens) : `${row.percentage}%`}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Composer ring for context-window usage; hover, click, tap, or Enter shows the provider's breakdown. */
export function NativeChatContextUsageRing({
  usage
}: {
  usage: NativeChatContextUsageSummary
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { filled, critical, tokens } = contextUsageRingReadout(usage)
  const percent = usage.percentage === null ? null : String(Math.round(usage.percentage * 10) / 10)
  const costText = usage.cost ? formatSessionCost(usage.cost, intlLocale) : null
  const label =
    tokens && percent !== null
      ? t(
          'components.native-chat.contextUsage.label',
          'Context {{used}} of {{window}} tokens, {{percent}}% used',
          { ...tokens, percent }
        )
      : percent !== null
        ? t('components.native-chat.contextUsage.percentLabel', 'Context {{percent}}% used', {
            percent
          })
        : t('components.native-chat.contextUsage.title', 'Context')
  const costLabel = costText
    ? t('components.native-chat.contextUsage.costLabel', 'Session cost {{cost}}', {
        cost: costText
      })
    : null
  const { open, setOpen, setOpenAfterHover } = useContextCardOpen()
  const rows = keyContextUsageRows(usage.rows)
  const counted = rows.filter(({ row }) => !row.deferred)
  const deferred = rows.filter(({ row }) => row.deferred)
  return (
    <div
      className="flex"
      // Only mouse hover drives delays; touch leaves before click, and portal entry must cancel pending close.
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') {
          setOpenAfterHover(true)
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') {
          setOpenAfterHover(false)
        }
      }}
      onContextMenu={() => setOpen(false)}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={costLabel ? `${label}; ${costLabel}` : label}
            aria-expanded={open}
            data-native-chat-context-usage={usage.percentage ?? 'unknown'}
            data-native-chat-context-usage-estimated={usage.estimated ? 'true' : undefined}
            className={cn(
              'flex h-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring',
              costText
                ? 'min-w-7 gap-1 px-1.5 pointer-coarse:h-11 pointer-coarse:min-w-11'
                : 'size-7 pointer-coarse:size-11',
              critical && 'text-destructive'
            )}
            // A read-only readout: clicking it must not pull focus out of the composer.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              // Open, never toggle: a hover already opened it, and a click must not close it.
              event.preventDefault()
              setOpen(true)
            }}
          >
            <svg
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              aria-hidden="true"
              className="-rotate-90"
            >
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={RING_STROKE}
                className="opacity-25"
              />
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={RING_STROKE}
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={RING_CIRCUMFERENCE * (1 - filled / 100)}
              />
            </svg>
            {costText ? (
              // The button's aria-label already carries the cost, so hide the visual text from AT.
              <span aria-hidden="true" className="text-xs tabular-nums">
                {costText}
              </span>
            ) : null}
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label}
          side="top"
          align="end"
          sideOffset={8}
          className="w-72"
          onOpenAutoFocus={(event) => event.preventDefault()}
          // Closing on pointer leave or Escape would otherwise focus the ring and strand typing.
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="p-4">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-foreground">
                {t('components.native-chat.contextUsage.title', 'Context')}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {tokens
                  ? percent !== null
                    ? `${tokens.used}/${tokens.window} (${percent}%)`
                    : `${tokens.used}/${tokens.window}`
                  : percent !== null
                    ? `${percent}%`
                    : '—'}
              </span>
            </div>
            {usage.percentage !== null ? (
              <Progress value={filled} aria-label={label} className="mt-2 h-1.5" />
            ) : null}
            {costText ? (
              <div className="mt-3 flex items-baseline justify-between gap-3 text-xs">
                <span className="text-muted-foreground">
                  {t('components.native-chat.contextUsage.costTitle', 'Session cost')}
                </span>
                <span className="tabular-nums text-foreground">{costText}</span>
              </div>
            ) : null}
            {usage.turnCost ? (
              <div className="mt-3 text-xs">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">
                    {t('components.native-chat.contextUsage.lastTurnCost', 'Last turn')}
                  </span>
                  <span
                    className={cn(
                      'tabular-nums',
                      usage.turnCost.check ? 'text-destructive' : 'text-foreground'
                    )}
                  >
                    {formatTurnCost(usage.turnCost, intlLocale)}
                  </span>
                </div>
                {usage.turnCost.tokens ? (
                  <dl className="mt-1 space-y-1 text-muted-foreground">
                    {(
                      [
                        [
                          t('components.native-chat.contextUsage.freshInput', 'Uncached input'),
                          usage.turnCost.tokens.freshInput
                        ],
                        [
                          t('components.native-chat.contextUsage.output', 'Output tokens'),
                          usage.turnCost.tokens.output
                        ],
                        [
                          t('components.native-chat.contextUsage.cacheRead', 'Cache read'),
                          usage.turnCost.tokens.cacheRead
                        ],
                        [
                          t('components.native-chat.contextUsage.cacheWrite', 'Cache write'),
                          usage.turnCost.tokens.cacheWrite
                        ]
                      ] as const
                    ).map(([name, count]) => (
                      <div key={name} className="flex items-baseline justify-between gap-3">
                        <dt>{name}</dt>
                        <dd className="tabular-nums">{formatContextTokenCount(count)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
            ) : null}
            {counted.length > 0 ? <ContextUsageRowList rows={counted} className="mt-3" /> : null}
            {deferred.length > 0 ? (
              <div className="mt-3 border-t border-border pt-3">
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'components.native-chat.contextUsage.deferredNote',
                    'Loaded on demand. Not counted in the used total.'
                  )}
                </p>
                <ContextUsageRowList rows={deferred} className="mt-2" />
              </div>
            ) : null}
            {usage.estimated ? (
              <p className="mt-3 text-2xs text-muted-foreground">
                {t(
                  'components.native-chat.contextUsage.estimated',
                  'Estimated from the last response.'
                )}
              </p>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
