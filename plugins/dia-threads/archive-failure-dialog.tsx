import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button
} from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Fragment, useCallback, useState } from 'react'
import { type ArchiveFailure, useShownArchiveFailures } from './archive-failures'
import {
  dismissArchiveDetails,
  RETIREMENT_COPY,
  retryArchiveFailures,
  severalFailedTitle,
  useAnyRetirement
} from './background-retirement'
import type { ArchiveLeftover } from './slots'

type Disarms = Map<PaneId, () => void>

const leftoverKeys = new WeakMap<ArchiveLeftover, number>()
let lastLeftoverKey = 0

const keyOf = (leftover: ArchiveLeftover): number => {
  const known = leftoverKeys.get(leftover)
  if (known !== undefined) return known
  lastLeftoverKey += 1
  leftoverKeys.set(leftover, lastLeftoverKey)
  return lastLeftoverKey
}

const titleOf = (failures: ReadonlyArray<ArchiveFailure>): string => {
  const [first] = failures
  if (first === undefined || failures.length > 1) {
    return severalFailedTitle(failures.length)
  }
  return first.problem._tag === 'NotArchived'
    ? RETIREMENT_COPY.archive.failedTitle(first.name)
    : `${first.name} is archived, but its worktree is still on disk`
}

function FailureSection({
  failure,
  named,
  disarms
}: {
  readonly failure: ArchiveFailure
  readonly named: boolean
  readonly disarms: Disarms
}) {
  const { paneId, problem } = failure
  const retrying = useAnyRetirement([paneId])
  const onArmedChange = useCallback(
    (disarm: (() => void) | undefined) => {
      if (disarm === undefined) disarms.delete(paneId)
      else disarms.set(paneId, disarm)
    },
    [disarms, paneId]
  )
  const onCleared = useCallback(() => retryArchiveFailures([paneId]), [paneId])

  return (
    <section aria-label={failure.name} className="flex min-w-0 flex-col gap-2">
      {named && <h3 className="text-sm font-semibold text-foreground">{failure.name}</h3>}
      {problem._tag === 'NotArchived' ? (
        <p className="text-sm break-words whitespace-pre-line text-muted-foreground">
          {problem.reason}
        </p>
      ) : (
        <Fragment key={keyOf(problem.leftover)}>
          {problem.leftover.renderDetails({ retrying, onCleared, onArmedChange })}
        </Fragment>
      )}
    </section>
  )
}

/**
 * The dialog behind the `Show details` action of an archive failure toast: one section per thread,
 * with `Try again` for all of them. Closing it keeps the failures. Mount it once.
 */
export function ArchiveFailureDialog() {
  const failures = useShownArchiveFailures()
  const paneIds = failures.map((failure) => failure.paneId)
  const retrying = useAnyRetirement(paneIds)
  const [disarms] = useState<Disarms>(() => new Map())
  if (failures.length === 0) return null

  return (
    <AlertDialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        const armed = [...disarms.values()]
        if (details.reason === 'escape-key' && armed.length > 0) {
          details.cancel()
          for (const disarm of armed) disarm()
          return
        }
        dismissArchiveDetails(paneIds)
      }}
    >
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="leading-snug">{titleOf(failures)}</AlertDialogTitle>
        </AlertDialogHeader>

        <div className="flex max-h-[60vh] min-w-0 flex-col gap-6 overflow-y-auto">
          {failures.map((failure) => (
            <FailureSection
              key={failure.paneId}
              failure={failure}
              named={failures.length > 1}
              disarms={disarms}
            />
          ))}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Close</AlertDialogCancel>
          <Button loading={retrying} onClick={() => retryArchiveFailures(paneIds)}>
            Try again
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
