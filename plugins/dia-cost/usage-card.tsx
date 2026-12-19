import type { PluginServices } from '@dia/plugin'
import { followHost, RailFact } from '@dia/renderer-plugin'
import { exactTokens } from '@dia-plugin/dia-chat/token-count'
import { useAtomValue } from '@effect/atom-react'
import { Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { FollowRunUsage, type RunUsage } from './calls'
import { tokenTotal } from './usage'

/** Makes the atoms that follow each run's usage for the `dia-cost` renderer entry `ctx`. */
export const makeUsageAtoms = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.family((runId: string) => Atom.make(followHost(ctx, FollowRunUsage, { runId })))

/** The atom family {@link makeUsageAtoms} makes; {@link TokensRow} and the turn line read its atoms. */
export type UsageAtoms = ReturnType<typeof makeUsageAtoms>

/** Run `runId`'s latest usage from `usageAtoms`, or `undefined` before the first value arrives. */
export const useRunUsage = (usageAtoms: UsageAtoms, runId: string): RunUsage | undefined => {
  const result = useAtomValue(usageAtoms(runId))
  return AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
}

/**
 * The session rail's Tokens row for run `runId`: one `Tokens` line with the exact number of tokens
 * the run's main agent loop has used across all its turns. Renders nothing until the run has used
 * a token. It follows `usageAtoms(runId)`. Add it to `RailRowsSlot` with `addEntry`, binding
 * `usageAtoms` in a `({ paneId })` closure.
 */
export function TokensRow({
  runId,
  usageAtoms
}: {
  readonly runId: string
  readonly usageAtoms: UsageAtoms
}): React.JSX.Element | null {
  const usage = useRunUsage(usageAtoms, runId)
  const total = usage === undefined ? 0 : tokenTotal(usage.total)
  if (total === 0) return null
  return (
    <RailFact label="Tokens" title="Main agent loop, all turns">
      <span className="tabular-nums">{exactTokens(total)}</span>
    </RailFact>
  )
}
