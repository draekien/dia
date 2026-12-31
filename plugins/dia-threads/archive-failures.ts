import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Data, Effect, Option } from 'effect'
import { useSyncExternalStore } from 'react'
import type { ArchiveCheck, ArchiveChecks, ArchiveLeftover } from './slots'

/** Why an archive needs the user: the thread is still open, or it left something on disk. */
export type ArchiveProblem = Data.TaggedEnum<{
  NotArchived: { readonly reason: string }
  LeftBehind: { readonly leftover: ArchiveLeftover }
}>

/** Constructors and matchers for {@link ArchiveProblem}. */
export const ArchiveProblem = Data.taggedEnum<ArchiveProblem>()

/** One thread whose archive the user still has to act on. */
export interface ArchiveFailure {
  readonly paneId: PaneId
  readonly name: string
  readonly worktreePath: string | undefined
  readonly problem: ArchiveProblem
}

let failures: ReadonlyArray<ArchiveFailure> = []
let requested: ReadonlyArray<PaneId> = []
let shown: ReadonlyArray<ArchiveFailure> = []
const listeners = new Set<() => void>()
const checks = new Set<ArchiveCheck>()

const publish = () => {
  shown = failures.filter((failure) => requested.includes(failure.paneId))
  if (shown.length === 0) requested = []
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The failure of `paneId`, or `undefined`. */
export const archiveFailureOf = (paneId: PaneId): ArchiveFailure | undefined =>
  failures.find((failure) => failure.paneId === paneId)

/** Adds `failure`, replacing in place an earlier one of the same pane. */
export const recordArchiveFailure = (failure: ArchiveFailure): void => {
  failures =
    archiveFailureOf(failure.paneId) === undefined
      ? [...failures, failure]
      : failures.map((current) => (current.paneId === failure.paneId ? failure : current))
  publish()
}

/** Removes the failure of `paneId`, if any. */
export const clearArchiveFailure = (paneId: PaneId): void => {
  if (archiveFailureOf(paneId) === undefined) return
  failures = failures.filter((failure) => failure.paneId !== paneId)
  publish()
}

/**
 * Shows the failures of `paneIds` in the dialog, beside those it already shows. Panes without a
 * failure are left out.
 */
export const showArchiveFailures = (paneIds: ReadonlyArray<PaneId>): void => {
  requested = [...shown.map((failure) => failure.paneId), ...paneIds]
  publish()
}

/** Hides the dialog. The failures stay. */
export const hideArchiveFailures = (): void => {
  requested = []
  publish()
}

/** Whether the dialog is showing the failure of `paneId`. */
export const isArchiveFailureShown = (paneId: PaneId): boolean =>
  shown.some((failure) => failure.paneId === paneId)

/** The failures the dialog shows, in the order first reported; re-renders on change. */
export function useShownArchiveFailures(): ReadonlyArray<ArchiveFailure> {
  return useSyncExternalStore(subscribe, () => shown)
}

/** The registry dia-threads provides under `ArchiveChecksKey`. */
export const archiveChecks: ArchiveChecks = {
  add: (check) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        checks.add(check)
      }),
      () =>
        Effect.sync(() => {
          checks.delete(check)
        })
    )
}

/**
 * Tells every registered check that the thread of `paneId` is about to be archived. Run the result
 * once the archive call has ended; it gives the first leftover a check reports. A thread without a
 * worktree has none.
 */
export const watchArchive = Effect.fnUntraced(function* (
  paneId: PaneId,
  worktreePath: string | undefined
) {
  const settles =
    worktreePath === undefined
      ? []
      : yield* Effect.forEach([...checks], (check) => check.watch({ paneId, worktreePath }))
  return (archived: boolean) =>
    Effect.forEach(settles, (settle) => settle(archived)).pipe(Effect.map(Option.firstSomeOf))
})
