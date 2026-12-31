import type { Git, GitError } from '@dia-plugin/dia-git/git'
import { Duration, Effect, Option, Result } from 'effect'
import {
  Failed,
  FastForwarded,
  HeadDetached,
  LocalCommits,
  NoDefaultBranch,
  NoRemote,
  OffDefaultBranch,
  Skipped,
  type SkipReason,
  type SyncOutcome,
  ThreadRunning,
  TrackedChanges,
  UpToDate
} from './calls'

/**
 * How long one checkout's calls to `origin` (the fetch and the creation of a missing `origin/HEAD`)
 * may run together, credential sign-in included, before they count as failed.
 */
export const FETCH_TIMEOUT = Duration.minutes(2)

const REMOTE = 'origin'
const REMOTE_PREFIX = `${REMOTE}/`

/** The `Failed` message of a fetch, or a creation of `origin/HEAD`, stopped by {@link FETCH_TIMEOUT}. */
export const FETCH_TIMED_OUT = `fetch timed out after ${Duration.toMinutes(FETCH_TIMEOUT)} minutes`

const skipped = (reason: SkipReason) => Result.fail(Skipped.make({ reason }))

const stop = (outcome: SyncOutcome) => Result.fail(outcome)

const commitCount = (log: string) => log.split(/\r?\n/).filter((line) => line.trim() !== '').length

const refreshedFromOrigin = (git: Git, directory: string) =>
  git.fetch(directory, REMOTE).pipe(
    Effect.andThen(() => git.createMissingRemoteHead(directory, REMOTE)),
    Effect.timeoutOption(FETCH_TIMEOUT)
  )

const hasTrackedChanges = (git: Git, directory: string) =>
  Effect.map(git.status(directory), (entries) => entries.some((entry) => entry.code !== '??'))

const checks = Effect.fnUntraced(function* (
  git: Git,
  directory: string,
  isBusy: Effect.Effect<boolean>
): Effect.fn.Return<
  Result.Result<{ readonly behind: number; readonly head: string }, SyncOutcome>,
  GitError
> {
  if (Option.isNone(yield* git.remoteUrl(directory, REMOTE))) return stop(NoRemote.make({}))
  if (Option.isNone(yield* refreshedFromOrigin(git, directory)))
    return stop(Failed.make({ message: FETCH_TIMED_OUT }))
  const remoteHead = yield* git.remoteHead(directory, REMOTE)
  if (Option.isNone(remoteHead)) return skipped(NoDefaultBranch.make({}))
  const head = remoteHead.value
  if (Option.isNone(yield* git.resolveCommit(directory, head))) {
    return skipped(NoDefaultBranch.make({}))
  }
  const current = yield* git.currentBranch(directory)
  if (Option.isNone(current)) return skipped(HeadDetached.make({}))
  const defaultBranch = head.startsWith(REMOTE_PREFIX) ? head.slice(REMOTE_PREFIX.length) : head
  if (current.value !== defaultBranch) {
    return skipped(OffDefaultBranch.make({ branch: current.value, defaultBranch }))
  }
  if (yield* hasTrackedChanges(git, directory)) return skipped(TrackedChanges.make({}))
  if (yield* isBusy) return skipped(ThreadRunning.make({}))
  const ahead = commitCount(yield* git.log(directory, ['--format=%H', `${head}..HEAD`]))
  if (ahead > 0) return skipped(LocalCommits.make({ ahead }))
  const behind = commitCount(yield* git.log(directory, ['--format=%H', `HEAD..${head}`]))
  if (behind === 0) return stop(UpToDate.make({}))
  return Result.succeed({ behind, head })
})

/**
 * Syncs the checkout at `directory` with `origin` and returns what it did. It fetches `origin`
 * and creates a missing `origin/HEAD` from it, then fast-forwards the checked-out branch to
 * `origin`'s default branch only when that branch is checked out, no tracked file has changes,
 * `isBusy` is false and the checkout has no commit `origin` lacks; otherwise it returns the
 * reason it did not. Never fails: a git failure, or calls to `origin` longer than
 * {@link FETCH_TIMEOUT}, return `Failed`.
 *
 * The checks before the fast-forward can be interrupted even inside an uninterruptible region,
 * and the fast-forward cannot. Run it together with the write of its outcome under
 * `Effect.uninterruptible` so that an interruption never separates a fast-forward from its
 * outcome.
 */
export const syncCheckout = Effect.fn('CheckoutSync.syncCheckout')(
  function* (git: Git, directory: string, isBusy: Effect.Effect<boolean>) {
    const checked = yield* Effect.interruptible(checks(git, directory, isBusy))
    if (Result.isFailure(checked)) {
      const outcome = checked.failure
      yield* outcome._tag === 'Failed'
        ? Effect.logWarning('Could not sync a checkout', { error: outcome.message })
        : Effect.logDebug('Left a checkout where it was', { outcome: outcome._tag })
      return outcome
    }
    const { head, behind } = checked.success
    yield* git.fastForward(directory, head)
    yield* Effect.logInfo('Fast-forwarded a checkout', { commits: behind })
    return FastForwarded.make({ commits: behind })
  },
  Effect.catch((error) =>
    Effect.logWarning('Could not sync a checkout', { error: error.message }).pipe(
      Effect.as(Failed.make({ message: error.message }))
    )
  ),
  (effect, _git, directory) => Effect.annotateLogs(effect, { directory })
)
