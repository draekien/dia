import {
  Button,
  cn,
  followHost,
  formatResetTime,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  tabOf,
  useWorkspace
} from '@dia/renderer-plugin'
import { FollowPlanUsage } from '@dia-plugin/dia-agent-adapters/calls'
import type { PlanLimits, PlanUsage, PlanWindow } from '@dia-plugin/dia-agent-adapters/plan-usage'
import { fractionColor } from '@dia-plugin/dia-chat/context-meter'
import { useAtomValue } from '@effect/atom-react'
import { DateTime, Option, Result } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { RefreshCwIcon } from 'lucide-react'
import { useState } from 'react'

/** Makes the atoms that follow each adapter's plan usage, served by `dia-agent-adapters`; one atom per adapter id. */
export const makePlanUsageAtoms = () =>
  Atom.family((adapter: string) =>
    Atom.make(followHost('dia-agent-adapters', FollowPlanUsage, { adapter }))
  )

/** The atom family {@link makePlanUsageAtoms} makes; {@link PlanLimitsCard} reads its atoms. */
export type PlanUsageAtoms = ReturnType<typeof makePlanUsageAtoms>

const timeOf = (time: DateTime.Utc, nowMs: number): string =>
  formatResetTime(DateTime.toEpochMillis(time), nowMs)

const shownPercent = (usedPercent: number): number => Math.round(usedPercent)

function WindowRow({
  label,
  window,
  nowMs
}: {
  readonly label: string
  readonly window: PlanWindow
  readonly nowMs: number
}): React.JSX.Element {
  const percent = shownPercent(window.usedPercent)
  const resets = window.resetsAt === null ? null : `Resets ${timeOf(window.resetsAt, nowMs)}`
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate">{label}</span>
        <span className="font-medium tabular-nums">{percent}%</span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot take the computed fill colour */}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={resets === null ? `${percent}% used` : `${percent}% used, ${resets}`}
        className="h-1.5 w-full overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none"
          style={{
            width: `${percent}%`,
            backgroundColor: fractionColor(window.usedPercent / 100)
          }}
        />
      </div>
      {resets !== null && <p className="text-muted-foreground text-xs">{resets}</p>}
    </div>
  )
}

const rowsOf = (limits: PlanLimits): ReadonlyArray<{ label: string; window: PlanWindow }> => [
  ...(limits.session === null ? [] : [{ label: 'Session', window: limits.session }]),
  ...(limits.weekly === null ? [] : [{ label: 'Weekly, all models', window: limits.weekly }]),
  ...limits.models.map((window) => ({ label: `Weekly, ${window.model}`, window }))
]

/**
 * The plan limits of one adapter: a row with a meter for the session window, the weekly window
 * and each per-model weekly window present in `usage`, then when they were read and a refresh
 * button that calls `onRefresh`. Times are shown relative to `nowMs` (epoch milliseconds).
 * Renders nothing for `NoPlanLimits`, so the session rail hides the card.
 */
export function PlanLimitsView({
  usage,
  nowMs,
  onRefresh
}: {
  readonly usage: PlanUsage
  readonly nowMs: number
  readonly onRefresh: () => void
}): React.JSX.Element | null {
  if (usage._tag === 'NoPlanLimits') return null
  return (
    <div className="flex flex-col gap-3">
      {rowsOf(usage).map(({ label, window }) => (
        <WindowRow key={label} label={label} window={window} nowMs={nowMs} />
      ))}
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">Read {timeOf(usage.readAt, nowMs)}</p>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Refresh plan limits"
                disabled={usage.refreshing}
                onClick={onRefresh}
              >
                <RefreshCwIcon className={cn(usage.refreshing && 'motion-safe:animate-spin')} />
              </Button>
            }
          />
          <TooltipContent>Read the plan limits again</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

function AdapterPlanLimits({
  adapter,
  planUsageAtoms,
  refresh
}: {
  readonly adapter: string
  readonly planUsageAtoms: PlanUsageAtoms
  readonly refresh: (adapter: string) => void
}): React.JSX.Element | null {
  const result = useAtomValue(planUsageAtoms(adapter))
  // @effect-diagnostics-next-line globalDate:off -- the card shows reset times against the wall clock; no Effect runtime exists in the renderer.
  const [nowMs] = useState(() => Date.now())
  const usage = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (usage === undefined) return null
  return <PlanLimitsView usage={usage} nowMs={nowMs} onRefresh={() => refresh(adapter)} />
}

/**
 * The session rail's Plan limits card body for pane `paneId`: the plan limits of the adapter the
 * pane's thread runs on, followed through `planUsageAtoms`, with a refresh button that calls
 * `refresh` with the adapter id. Renders nothing until the pane's adapter and its plan limits are
 * known, and when the adapter reports none. Add it to `RailCardsSlot` with `addEntry`.
 */
export function PlanLimitsCard({
  paneId,
  planUsageAtoms,
  refresh
}: {
  readonly paneId: string
  readonly planUsageAtoms: PlanUsageAtoms
  readonly refresh: (adapter: string) => void
}): React.JSX.Element | null {
  const workspace = useWorkspace()
  if (workspace === undefined) return null
  const found = Result.getOrUndefined(tabOf(workspace, paneId))
  if (found === undefined) return null
  return (
    <AdapterPlanLimits
      adapter={found.tab.config.backend}
      planUsageAtoms={planUsageAtoms}
      refresh={refresh}
    />
  )
}
