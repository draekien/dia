import { actions, toast } from '@dia/renderer-plugin'
import type { PaneId } from '@shared/domain/pane'
import { Array as Arr, Effect, Semaphore } from 'effect'
import { useSyncExternalStore } from 'react'

/** Which change is made to a thread: archiving it, or deleting it. */
export type Retirement = 'archive' | 'delete'

/** The thread a retirement applies to: its pane and the name the failure toast shows. */
export interface RetirementTarget {
  readonly paneId: PaneId
  readonly name: string
}

/** The words for each retirement: the button verb, the in-progress text, and the failure toast title for a thread named `name`. */
export const RETIREMENT_COPY: Record<
  Retirement,
  {
    readonly verb: string
    readonly running: string
    readonly failedTitle: (name: string) => string
  }
> = {
  archive: {
    verb: 'Archive',
    running: 'Archiving…',
    failedTitle: (name) => `Could not archive ${name}`
  },
  delete: {
    verb: 'Delete',
    running: 'Deleting…',
    failedTitle: (name) => `Could not delete ${name}`
  }
}

/** The sentence shown when a call to dia's background process loses its connection. */
export const LOST_CONNECTION = "The connection to dia's background process was lost."

let running: ReadonlyMap<PaneId, Retirement> = new Map()
const failureToasts = new Map<PaneId, string>()
const listeners = new Set<() => void>()

const setRunning = (next: ReadonlyMap<PaneId, Retirement>) => {
  running = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const finish = (paneId: PaneId) => {
  const next = new Map(running)
  next.delete(paneId)
  setRunning(next)
}

const markRunning = (paneIds: ReadonlyArray<PaneId>, retirement: Retirement) => {
  const next = new Map(running)
  for (const paneId of paneIds) next.set(paneId, retirement)
  setRunning(next)
}

const forgetToast = (id: string) => {
  for (const [paneId, toastId] of failureToasts) {
    if (toastId === id) failureToasts.delete(paneId)
  }
}

const closeFailureToast = (paneId: PaneId) => {
  const id = failureToasts.get(paneId)
  if (id === undefined) return
  forgetToast(id)
  toast.close(id)
}

const runRetirement = (
  target: RetirementTarget,
  retirement: Retirement
): Promise<string | null> => {
  closeFailureToast(target.paneId)
  const change = retirement === 'archive' ? actions.archiveTab : actions.deleteTab
  return change(target.paneId)
    .catch(() => LOST_CONNECTION)
    .then((reason) => {
      finish(target.paneId)
      return reason
    })
}

const logNotRetired = (target: RetirementTarget, retirement: Retirement, reason: string) =>
  Effect.runFork(
    Effect.logWarning('A thread was not retired', { paneId: target.paneId, retirement, reason })
  )

const showFailureToast = (
  targets: ReadonlyArray<RetirementTarget>,
  title: string,
  description: string,
  retry: () => void
) => {
  const id: string = toast.add({
    title,
    description,
    type: 'error',
    timeout: 0,
    actionProps: { children: 'Try again', onClick: retry },
    onClose: (): void => forgetToast(id)
  })
  for (const target of targets) failureToasts.set(target.paneId, id)
}

const reportFailure = (target: RetirementTarget, retirement: Retirement, reason: string) => {
  logNotRetired(target, retirement, reason)
  showFailureToast([target], RETIREMENT_COPY[retirement].failedTitle(target.name), reason, () =>
    retireInBackground(target, retirement)
  )
}

interface Failure {
  readonly target: RetirementTarget
  readonly reason: string
}

const LISTED_FAILURES = 5

const firstLine = (reason: string): string => reason.split('\n', 1)[0] ?? reason

const failuresText = (failures: ReadonlyArray<Failure>): string => {
  const listed = failures
    .slice(0, LISTED_FAILURES)
    .map((failure) => `${failure.target.name}: ${firstLine(failure.reason)}`)
  const more = failures.length - listed.length
  return more > 0 ? [...listed, `and ${more} more`].join('; ') : listed.join('; ')
}

const reportFailures = (failures: ReadonlyArray<Failure>) => {
  if (!Arr.isReadonlyArrayNonEmpty(failures)) return
  const [first] = failures
  if (failures.length === 1) {
    reportFailure(first.target, 'archive', first.reason)
    return
  }
  for (const failure of failures) logNotRetired(failure.target, 'archive', failure.reason)
  const targets = Arr.map(failures, (failure) => failure.target)
  showFailureToast(
    targets,
    `Could not archive ${failures.length} threads`,
    failuresText(failures),
    () => archiveAllInBackground(targets)
  )
}

/**
 * Starts archiving or deleting `target` without waiting for it. While the host works,
 * {@link useRetirement} returns `retirement` for the target's pane. When the host refuses or the
 * connection is lost, shows one error toast naming the thread with a `Try again` action. A call for
 * a pane that is already being retired is ignored. Call it only after the user has confirmed.
 */
export const retireInBackground = (target: RetirementTarget, retirement: Retirement): void => {
  const { paneId } = target
  if (running.has(paneId)) {
    Effect.runFork(Effect.logDebug('Ignored a retirement already running', { paneId, retirement }))
    return
  }
  markRunning([paneId], retirement)
  Effect.runFork(Effect.logInfo('Retiring a thread in the background', { paneId, retirement }))
  runRetirement(target, retirement).then((reason) => {
    if (reason === null) {
      Effect.runFork(Effect.logInfo('Retired a thread', { paneId, retirement }))
      return
    }
    reportFailure(target, retirement, reason)
  })
}

const bulkArchiveLock = Semaphore.makeUnsafe(1)

/**
 * Archives every thread in `targets`, one after another and after any earlier call's threads,
 * without waiting. While it runs,
 * {@link useRetirement} returns `'archive'` for every target pane; a target already being retired
 * is skipped. A failure does not stop later targets. When all have finished, one failure shows the
 * same toast as {@link retireInBackground}; several show one toast naming the first 5 failed
 * threads with their reasons and a `Try again` action that archives only the failed ones. Call it
 * only after the user has confirmed.
 */
export const archiveAllInBackground = (
  targets: Arr.NonEmptyReadonlyArray<RetirementTarget>
): void => {
  const fresh = targets.filter((target) => !running.has(target.paneId))
  if (fresh.length < targets.length) {
    Effect.runFork(
      Effect.logDebug('Skipped threads already being retired', {
        skipped: targets.length - fresh.length
      })
    )
  }
  if (fresh.length === 0) return
  markRunning(
    fresh.map((target) => target.paneId),
    'archive'
  )
  Effect.runFork(Effect.logInfo('Archiving threads in the background', { count: fresh.length }))
  Effect.runFork(bulkArchiveLock.withPermits(1)(archiveInOrder(fresh)))
}

const archiveInOrder = Effect.fn('archiveInOrder')(function* (
  targets: ReadonlyArray<RetirementTarget>
) {
  const outcomes = yield* Effect.forEach(targets, (target) =>
    Effect.promise(() => runRetirement(target, 'archive')).pipe(
      Effect.map((reason) => (reason === null ? null : { target, reason }))
    )
  )
  const failures = outcomes.filter((outcome) => outcome !== null)
  yield* Effect.logInfo('Archived threads', {
    archived: targets.length - failures.length,
    failed: failures.length
  })
  reportFailures(failures)
})

/** The retirement in progress for `paneId`, or `null`. Read it in an event handler; in render, use {@link useRetirement}. */
export const retirementOf = (paneId: PaneId): Retirement | null => running.get(paneId) ?? null

/** The retirement in progress for `paneId`, or `null`. Re-renders the caller when it starts or ends. */
export function useRetirement(paneId: PaneId): Retirement | null {
  return useSyncExternalStore(subscribe, () => retirementOf(paneId))
}
