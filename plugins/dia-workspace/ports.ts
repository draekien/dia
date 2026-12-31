import type { PathsMoved } from '@dia/plugin'
import type { AppendEntry, RunEventWriteError } from '@dia-plugin/dia-run-events/run-events'
import type { Worktrees as ProvidedWorktrees } from '@dia-plugin/dia-worktrees/worktrees'
import {
  Context,
  Data,
  Effect,
  Layer,
  type Option,
  type Scope,
  type Stream,
  SubscriptionRef
} from 'effect'

/**
 * The run event log as the workspace writes it. `append` fails with `RunEventWriteError` while no
 * run event log is provided.
 */
export class RunLog extends Context.Service<
  RunLog,
  {
    readonly append: (
      runId: string,
      entries: ReadonlyArray<AppendEntry>
    ) => Effect.Effect<unknown, RunEventWriteError>
  }
>()('dia-workspace/RunLog') {}

/** The worktrees plugin closed while a call using its `Worktrees` was still running. */
export class WorktreesWithdrawnError extends Data.TaggedError('WorktreesWithdrawnError')<{
  readonly message: string
}> {}

/**
 * The git worktree operations of the worktrees plugin. `use` runs `f` with them, or returns `None`
 * without running `f` when no plugin provides them.
 */
export class Worktrees extends Context.Service<
  Worktrees,
  {
    readonly use: <A, E>(
      f: (gitOps: ProvidedWorktrees) => Effect.Effect<A, E>
    ) => Effect.Effect<Option.Option<A>, E | WorktreesWithdrawnError>
  }
>()('dia-workspace/Worktrees') {}

/** The folder moves the workspace has to apply to the paths it stores. */
export class PathOwner extends Context.Service<
  PathOwner,
  {
    /** Gives `handle` every move not yet applied, now and later, until the scope closes. */
    readonly subscribe: (
      handle: (move: PathsMoved) => Effect.Effect<void>
    ) => Effect.Effect<void, never, Scope.Scope>
  }
>()('dia-workspace/PathOwner') {}

/** The outcome of each save, for the user to see. */
export class SaveStatusFeed extends Context.Service<
  SaveStatusFeed,
  {
    readonly report: (problem: string | null) => Effect.Effect<void>
    /** The latest problem, `null` for none, then each later report. */
    readonly changes: Stream.Stream<string | null>
  }
>()('dia-workspace/SaveStatusFeed') {}

/** The live {@link SaveStatusFeed}. */
export const SaveStatusFeedLive = Layer.effect(
  SaveStatusFeed,
  Effect.map(SubscriptionRef.make<string | null>(null), (ref) => ({
    report: (problem: string | null) => SubscriptionRef.set(ref, problem),
    changes: SubscriptionRef.changes(ref)
  }))
)
