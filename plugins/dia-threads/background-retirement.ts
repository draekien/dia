import { toast } from '@dia/renderer-plugin'
import { type WorkspaceActions, workspaceActionsOrAbsent } from '@dia-plugin/dia-workspace/ui'
import type { PaneId, Tab } from '@dia-plugin/dia-workspace/workspace'
import { Array as Arr, Effect, Option, Semaphore } from 'effect'
import { useSyncExternalStore } from 'react'
import {
  type ArchiveFailure,
  ArchiveProblem,
  archiveFailureOf,
  clearArchiveFailure,
  hideArchiveFailures,
  isArchiveFailureShown,
  recordArchiveFailure,
  showArchiveFailures,
  watchArchive
} from './archive-failures'

/** Which change is made to a thread: archiving it, or deleting it. */
export type Retirement = 'archive' | 'delete'

/** The thread a retirement applies to: its pane, the name its toast shows, and its worktree. */
export interface RetirementTarget {
  readonly paneId: PaneId
  readonly name: string
  readonly worktreePath: string | undefined
}

/** The words for each retirement: the in-progress text, and the failure toast title for a thread named `name`. */
export const RETIREMENT_COPY: Record<
  Retirement,
  {
    readonly running: string
    readonly failedTitle: (name: string) => string
  }
> = {
  archive: {
    running: 'Archiving…',
    failedTitle: (name) => `Could not archive ${name}`
  },
  delete: {
    running: 'Deleting…',
    failedTitle: (name) => `Could not delete ${name}`
  }
}

/** The title of the toast and dialog that report `count` threads, two or more, at once. */
export const severalFailedTitle = (count: number): string =>
  `Could not finish archiving ${count} threads`

/** The retirement target of `tab`. */
export const retirementTargetOf = (tab: Tab): RetirementTarget => ({
  paneId: tab.config.paneId,
  name: tab.name,
  worktreePath: tab.config.worktree?.path
})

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

const releaseToast = (paneId: PaneId) => {
  const id = failureToasts.get(paneId)
  if (id === undefined) return
  failureToasts.delete(paneId)
  if (panesOfToast(id).length === 0) toast.close(id)
}

const panesOfToast = (id: string): ReadonlyArray<PaneId> =>
  [...failureToasts].filter(([, toastId]) => toastId === id).map(([paneId]) => paneId)

const resolveFailure = (paneId: PaneId) => {
  clearArchiveFailure(paneId)
  releaseToast(paneId)
}

let workspaceActions: () => WorkspaceActions = () => workspaceActionsOrAbsent(undefined)

/**
 * Sets where retirements get the actions that archive and delete threads. `dia-threads` calls it in
 * its setup; until then every retirement fails as a lost connection does.
 */
export const bindRetirementActions = (actions: () => WorkspaceActions): void => {
  workspaceActions = actions
}

const callChange = (paneId: PaneId, retirement: Retirement): Promise<string | null> => {
  const { archiveTab, deleteTab } = workspaceActions()
  const change = retirement === 'archive' ? archiveTab : deleteTab
  return change(paneId).catch(() => LOST_CONNECTION)
}

const logNotRetired = (paneId: PaneId, retirement: Retirement, reason: string) =>
  Effect.logWarning('A thread was not retired', { paneId, retirement, reason })

const addToast = (
  paneIds: ReadonlyArray<PaneId>,
  title: string,
  description: string,
  action: { readonly children: string; readonly onClick: () => void },
  onDismiss?: (paneId: PaneId) => void
) => {
  const id: string = toast.add({
    title,
    description,
    type: 'error',
    timeout: 0,
    actionProps: action,
    onClose: (): void => {
      for (const paneId of panesOfToast(id)) {
        failureToasts.delete(paneId)
        onDismiss?.(paneId)
      }
    }
  })
  for (const paneId of paneIds) failureToasts.set(paneId, id)
}

const reportDeleteFailure = (target: RetirementTarget, reason: string) => {
  Effect.runFork(logNotRetired(target.paneId, 'delete', reason))
  addToast([target.paneId], RETIREMENT_COPY.delete.failedTitle(target.name), reason, {
    children: 'Try again',
    onClick: () => retireInBackground(target, 'delete')
  })
}

const LISTED_FAILURES = 5

const firstLine = (reason: string): string => reason.split('\n', 1)[0] ?? reason

const namesText = (failures: ReadonlyArray<ArchiveFailure>): string => {
  const listed = failures.slice(0, LISTED_FAILURES).map((failure) => failure.name)
  const more = failures.length - listed.length
  return more > 0 ? `${listed.join(', ')}, and ${more} more` : listed.join(', ')
}

const toastText = (
  failures: Arr.NonEmptyReadonlyArray<ArchiveFailure>
): { readonly title: string; readonly description: string } => {
  const [first] = failures
  if (failures.length > 1) {
    return {
      title: severalFailedTitle(failures.length),
      description: namesText(failures)
    }
  }
  if (first.problem._tag === 'NotArchived') {
    return {
      title: RETIREMENT_COPY.archive.failedTitle(first.name),
      description: firstLine(first.problem.reason)
    }
  }
  return {
    title: `${first.name}: worktree still on disk`,
    description: first.problem.leftover.summary
  }
}

const reportArchiveFailures = (failures: ReadonlyArray<ArchiveFailure>) => {
  for (const failure of failures) recordArchiveFailure(failure)
  const untoasted = failures.filter(
    (failure) => !failureToasts.has(failure.paneId) && !isArchiveFailureShown(failure.paneId)
  )
  if (!Arr.isReadonlyArrayNonEmpty(untoasted)) return
  const paneIds = untoasted.map((failure) => failure.paneId)
  const { title, description } = toastText(untoasted)
  addToast(
    paneIds,
    title,
    description,
    { children: 'Show details', onClick: () => showDetails(paneIds) },
    clearArchiveFailure
  )
}

const failuresOf = (paneIds: ReadonlyArray<PaneId>): ReadonlyArray<ArchiveFailure> =>
  paneIds.flatMap((paneId) => archiveFailureOf(paneId) ?? [])

const showDetails = (paneIds: ReadonlyArray<PaneId>) => {
  showArchiveFailures(paneIds)
  for (const paneId of paneIds) releaseToast(paneId)
}

/**
 * Closes the archive failure dialog showing `paneIds`. Each of them that still has a failure gets
 * its error toast back.
 */
export const dismissArchiveDetails = (paneIds: ReadonlyArray<PaneId>): void => {
  hideArchiveFailures()
  reportArchiveFailures(failuresOf(paneIds))
}

const failureFor = (target: RetirementTarget, problem: ArchiveProblem): ArchiveFailure => ({
  paneId: target.paneId,
  name: target.name,
  worktreePath: target.worktreePath,
  problem
})

const archiveOnce = Effect.fnUntraced(function* (target: RetirementTarget) {
  const settle = yield* watchArchive(target.paneId, target.worktreePath)
  const reason = yield* Effect.promise(() => callChange(target.paneId, 'archive'))
  const leftover = yield* settle(reason === null)
  if (reason !== null) {
    yield* logNotRetired(target.paneId, 'archive', reason)
    return Option.some(failureFor(target, ArchiveProblem.NotArchived({ reason })))
  }
  yield* Effect.logInfo('Archived a thread', {
    paneId: target.paneId,
    leftOnDisk: Option.isSome(leftover)
  })
  return Option.map(leftover, (found) =>
    failureFor(target, ArchiveProblem.LeftBehind({ leftover: found }))
  )
})

const archiveAndFinish = (target: RetirementTarget) =>
  archiveOnce(target).pipe(Effect.ensuring(Effect.sync(() => finish(target.paneId))))

/**
 * Starts archiving or deleting `target` without waiting for it. While the host works,
 * {@link useRetirement} returns `retirement` for the target's pane. A failed delete shows an error
 * toast with a `Try again` action. An archive that is refused, loses the connection or leaves
 * something on disk shows an error toast with a `Show details` action. A call for a pane that is
 * already being retired is ignored. Call it for a delete only after the user has confirmed.
 */
export const retireInBackground = (target: RetirementTarget, retirement: Retirement): void => {
  const { paneId } = target
  if (running.has(paneId)) {
    Effect.runFork(Effect.logDebug('Ignored a retirement already running', { paneId, retirement }))
    return
  }
  resolveFailure(paneId)
  markRunning([paneId], retirement)
  Effect.runFork(Effect.logInfo('Retiring a thread in the background', { paneId, retirement }))
  if (retirement === 'archive') {
    Effect.runFork(
      archiveAndFinish(target).pipe(
        Effect.map((failure) => reportArchiveFailures(Option.toArray(failure)))
      )
    )
    return
  }
  callChange(paneId, 'delete').then((reason) => {
    finish(paneId)
    if (reason === null) {
      Effect.runFork(Effect.logInfo('Deleted a thread', { paneId }))
      return
    }
    reportDeleteFailure(target, reason)
  })
}

const bulkArchiveLock = Semaphore.makeUnsafe(1)

/**
 * Archives every thread in `targets`, one after another and after any earlier call's threads,
 * without waiting. While it runs, {@link useRetirement} returns `'archive'` for every target pane;
 * a target already being retired is skipped. A failure does not stop later targets. When all have
 * finished, the failures share one toast with a `Show details` action. Call it only after the user
 * has confirmed.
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
  for (const target of fresh) resolveFailure(target.paneId)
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
  const outcomes = yield* Effect.forEach(targets, archiveAndFinish)
  const failures = Arr.getSomes(outcomes)
  yield* Effect.logInfo('Archived threads', {
    archived: targets.length - failures.length,
    failed: failures.length
  })
  reportArchiveFailures(failures)
})

const settleRetry = (previous: ArchiveFailure, next: Option.Option<ArchiveFailure>) => {
  if (Option.isNone(next)) {
    resolveFailure(previous.paneId)
    return
  }
  const id = failureToasts.get(previous.paneId)
  const retitled =
    id !== undefined &&
    panesOfToast(id).length === 1 &&
    previous.problem._tag !== next.value.problem._tag
  if (retitled) releaseToast(previous.paneId)
  reportArchiveFailures([next.value])
}

const tryAgain = (failure: ArchiveFailure) => {
  if (failure.problem._tag === 'NotArchived') return archiveOnce(failure)
  return Effect.map(
    failure.problem.leftover.retry,
    Option.map((left) => failureFor(failure, ArchiveProblem.LeftBehind({ leftover: left })))
  )
}

const retryOne = Effect.fnUntraced(function* (failure: ArchiveFailure) {
  const next = yield* tryAgain(failure).pipe(
    Effect.ensuring(Effect.sync(() => finish(failure.paneId)))
  )
  settleRetry(failure, next)
})

/**
 * Tries again for each of `paneIds` that has a failure and is not already being retired: a thread
 * that was not archived is archived, and a leftover is removed. {@link useRetirement} returns
 * `'archive'` for those panes from the call until each one ends.
 */
export const retryArchiveFailures = (paneIds: ReadonlyArray<PaneId>): void => {
  const due = failuresOf(paneIds.filter((paneId) => !running.has(paneId)))
  if (due.length === 0) return
  markRunning(
    due.map((failure) => failure.paneId),
    'archive'
  )
  Effect.runFork(Effect.logInfo('Trying failed archives again', { count: due.length }))
  Effect.runFork(bulkArchiveLock.withPermits(1)(Effect.forEach(due, retryOne, { discard: true })))
}

/** The retirement in progress for `paneId`, or `null`. Read it in an event handler; in render, use {@link useRetirement}. */
export const retirementOf = (paneId: PaneId): Retirement | null => running.get(paneId) ?? null

/** The retirement in progress for `paneId`, or `null`. Re-renders the caller when it starts or ends. */
export function useRetirement(paneId: PaneId): Retirement | null {
  return useSyncExternalStore(subscribe, () => retirementOf(paneId))
}

/** Whether any of `paneIds` is being retired. Re-renders the caller when that changes. */
export function useAnyRetirement(paneIds: ReadonlyArray<PaneId>): boolean {
  return useSyncExternalStore(subscribe, () => paneIds.some((paneId) => running.has(paneId)))
}
