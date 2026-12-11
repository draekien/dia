import type { PluginServices } from '@dia/plugin'
import { followHost, openSettings, toast } from '@dia/renderer-plugin'
import { Effect, Option, type Scope, Stream } from 'effect'
import { type LedgerEntry, WatchWorktrees, WORKTREES_PLUGIN } from './calls'

/**
 * The entries of `next` that are `Leftover` and were in another state, or absent, in `previous`.
 * Pass `undefined` as `previous` for the first list, which returns no entries.
 */
export const newLeftovers = (
  previous: ReadonlyArray<LedgerEntry> | undefined,
  next: ReadonlyArray<LedgerEntry>
): ReadonlyArray<LedgerEntry> => {
  if (previous === undefined) return []
  const before = new Map(previous.map((entry) => [entry.info.path, entry.state._tag]))
  return next.filter(
    (entry) => entry.state._tag === 'Leftover' && before.get(entry.info.path) !== 'Leftover'
  )
}

const toastLeftover = (entry: LedgerEntry) => {
  const reason = entry.state._tag === 'Leftover' ? entry.state.reason : ''
  toast.add({
    title: 'Worktree folder still on disk',
    description: (
      <>
        <span className="font-mono">{entry.info.branch}</span> ({entry.owner.label}):{' '}
        <span className="font-mono">{reason}</span>
      </>
    ),
    actionProps: {
      children: 'Open Worktrees settings',
      onClick: () => openSettings({ plugin: WORKTREES_PLUGIN, id: 'worktrees' })
    }
  })
}

/**
 * Forks, in the surrounding scope, a follower of `WatchWorktrees` for `ctx`, and returns at once.
 * `None` emissions keep the previous list; the first `Some` list is the baseline and toasts
 * nothing. A stream failure is logged at warning level and ends the follower.
 */
export const toastNewLeftovers = (
  ctx: Pick<PluginServices, 'name'>
): Effect.Effect<void, never, Scope.Scope> => {
  let previous: ReadonlyArray<LedgerEntry> | undefined
  return followHost(ctx, WatchWorktrees, {}).pipe(
    Stream.runForEach((list) =>
      Effect.gen(function* () {
        if (Option.isNone(list)) return
        const fresh = newLeftovers(previous, list.value)
        previous = list.value
        for (const entry of fresh) {
          yield* Effect.logInfo('Worktree folder still on disk', {
            path: entry.info.path,
            branch: entry.info.branch
          })
          toastLeftover(entry)
        }
      })
    ),
    Effect.catch((error) =>
      Effect.logWarning('Stopped following worktrees for leftover folders', { error })
    ),
    Effect.forkScoped,
    Effect.asVoid
  )
}
