import {
  type Worktrees as ProvidedWorktrees,
  WorktreesKey
} from '@dia-plugin/dia-worktrees/worktrees'
import { Deferred, Duration, Effect, Option, Ref, Semaphore } from 'effect'
import { type Worktrees, WorktreesWithdrawnError } from './ports'

const MAX_CALLS = 1_000
const DRAIN_LIMIT = Duration.seconds(30)

interface Provided {
  readonly gitOps: ProvidedWorktrees
  readonly calls: Semaphore.Semaphore
  readonly withdrawn: Deferred.Deferred<never, WorktreesWithdrawnError>
}

/**
 * The {@link Worktrees} of a plugin context. `provide` is the setup to pass to
 * `ctx.whenProvided([WorktreesKey], …)`; while it holds, `use` runs its function with the provided
 * `Worktrees`. Withdrawing them waits up to 30 seconds for running calls, then fails the rest with
 * `WorktreesWithdrawnError`.
 */
export const makeProvidedWorktrees = Effect.gen(function* () {
  const current = yield* Ref.make(Option.none<Provided>())

  const provide = ({ worktrees: gitOps }: { readonly worktrees: ProvidedWorktrees }) =>
    Effect.gen(function* () {
      const provided: Provided = {
        gitOps,
        calls: yield* Semaphore.make(MAX_CALLS),
        withdrawn: yield* Deferred.make<never, WorktreesWithdrawnError>()
      }
      yield* Effect.acquireRelease(Ref.set(current, Option.some(provided)), () =>
        Effect.gen(function* () {
          yield* Ref.set(current, Option.none())
          yield* provided.calls
            .withPermits(MAX_CALLS)(Effect.void)
            .pipe(Effect.interruptible, Effect.timeoutOption(DRAIN_LIMIT))
          yield* Deferred.fail(
            provided.withdrawn,
            new WorktreesWithdrawnError({
              message: `The plugin providing "${WorktreesKey.name}" closed while a call using it was running`
            })
          )
        })
      )
    })

  const use: Worktrees['Service']['use'] = (f) =>
    Effect.flatMap(
      Ref.get(current),
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: ({ gitOps, calls, withdrawn }) =>
          Effect.raceFirst(calls.withPermits(1)(f(gitOps)), Deferred.await(withdrawn)).pipe(
            Effect.asSome
          )
      })
    )

  return { use, provide }
})
