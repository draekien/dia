import {
  Button,
  FactLine,
  followHost,
  formatResetTime,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useNow,
  useServiceAtom
} from '@dia/renderer-plugin'
import { FollowPlanUsage } from '@dia-plugin/dia-agent-adapters/calls'
import type { PlanLimits, PlanUsage, PlanWindow } from '@dia-plugin/dia-agent-adapters/plan-usage'
import { fractionColor } from '@dia-plugin/dia-chat/meter-color'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { tabOf } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import { DateTime, Duration, Option, Result } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { RefreshCwIcon } from 'lucide-react'

/** Makes the atoms that follow each adapter's plan usage, served by `dia-agent-adapters`; one atom per adapter id. */
export const makePlanUsageAtoms = () =>
  Atom.family((adapter: string) =>
    Atom.make(followHost('dia-agent-adapters', FollowPlanUsage, { adapter }))
  )

/** The atom family {@link makePlanUsageAtoms} makes; {@link PlanLimitsRow} reads its atoms. */
export type PlanUsageAtoms = ReturnType<typeof makePlanUsageAtoms>

const timeOf = (time: DateTime.Utc, nowMs: number): string =>
  formatResetTime(DateTime.toEpochMillis(time), nowMs)

function WindowFact({
  label,
  window,
  nowMs
}: {
  readonly label: string
  readonly window: PlanWindow
  readonly nowMs: number
}): React.JSX.Element {
  const percent = Math.round(window.usedPercent)
  const resets = window.resetsAt === null ? null : `Resets ${timeOf(window.resetsAt, nowMs)}`
  const reading = resets === null ? `${percent}% used` : `${percent}% used, ${resets}`
  return (
    <FactLine label={label} title={reading}>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot take the computed fill colour */}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={reading}
        className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none"
          style={{
            width: `${percent}%`,
            backgroundColor: fractionColor(window.usedPercent / 100)
          }}
        />
      </div>
      <span className="w-9 shrink-0 text-right font-medium tabular-nums">{percent}%</span>
    </FactLine>
  )
}

const windowsOf = (limits: PlanLimits): ReadonlyArray<{ label: string; window: PlanWindow }> => [
  ...(limits.session === null ? [] : [{ label: 'Session', window: limits.session }]),
  ...(limits.weekly === null ? [] : [{ label: 'Weekly', window: limits.weekly }]),
  ...limits.models.map((window) => ({ label: `Weekly, ${window.model}`, window }))
]

/**
 * The plan limits of one adapter as session rail facts: a line with a meter for the session
 * window, the weekly window and each per-model weekly window present in `usage`, each naming its
 * reset time on hover, then a `Read` line with when they were read and a refresh button that calls
 * `onRefresh`. Times are shown relative to `nowMs` (epoch milliseconds). Renders nothing for
 * `NoPlanLimits`, so the session rail hides the row.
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
    <>
      {windowsOf(usage).map(({ label, window }) => (
        <WindowFact key={label} label={label} window={window} nowMs={nowMs} />
      ))}
      <FactLine label="Read">
        <span className="flex-1 truncate text-muted-foreground">{timeOf(usage.readAt, nowMs)}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Refresh plan limits"
                disabled={usage.refreshing}
                onClick={onRefresh}
              >
                {usage.refreshing ? <Spinner /> : <RefreshCwIcon />}
              </Button>
            }
          />
          <TooltipContent>Read the plan limits again</TooltipContent>
        </Tooltip>
      </FactLine>
    </>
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
  const nowMs = useNow(Duration.minutes(1))
  const usage = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (usage === undefined) return null
  return <PlanLimitsView usage={usage} nowMs={nowMs} onRefresh={() => refresh(adapter)} />
}

/**
 * The session rail's Plan limits row for pane `paneId`: the plan limits of the adapter the
 * pane's thread runs on, followed through `planUsageAtoms`, with a refresh button that calls
 * `refresh` with the adapter id. Renders nothing until the pane's adapter and its plan limits are
 * known, and when the adapter reports none. Add it to `RailRowsSlot` with `addEntry`, binding
 * `planUsageAtoms` and `refresh` in a `({ paneId })` closure.
 */
export function PlanLimitsRow({
  paneId,
  planUsageAtoms,
  refresh
}: {
  readonly paneId: string
  readonly planUsageAtoms: PlanUsageAtoms
  readonly refresh: (adapter: string) => void
}): React.JSX.Element | null {
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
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
