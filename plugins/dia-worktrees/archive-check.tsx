import type { PluginServices } from '@dia/plugin'
import { callHost, followHost } from '@dia/renderer-plugin'
import type {
  ArchiveCheck,
  ArchiveLeftover,
  ArchiveLeftoverProps
} from '@dia-plugin/dia-threads/slots'
import { Duration, Effect, Option, Stream } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { DeleteLeftover, WatchWorktrees } from './calls'
import { claimLeftover, releaseLeftover } from './leftover-toasts'
import { failureReason, isWindows, LockHolderList } from './lock-holders-list'

type Ctx = Pick<PluginServices, 'name'>

const CHECK_TIMEOUT = Duration.seconds(5)

const summaryText = (): string =>
  isWindows() ? 'Programs may be holding files in it.' : 'dia could not delete all of its files.'

function LeftoverDetails({
  ctx,
  path,
  reason,
  retrying,
  onCleared,
  onArmedChange
}: ArchiveLeftoverProps & {
  readonly ctx: Ctx
  readonly path: string
  readonly reason: string
}) {
  const [armed, setArmed] = useState<number | undefined>(undefined)
  const disarm = useCallback(() => setArmed(undefined), [])
  useEffect(() => {
    onArmedChange(armed === undefined ? undefined : disarm)
    return () => onArmedChange(undefined)
  }, [armed, disarm, onArmedChange])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        dia could not delete the files in the worktree. Close the programs using it, then try again.
      </p>
      <p className="font-mono text-xs break-all text-foreground">{path}</p>
      <p className="text-xs break-words text-destructive">{reason}</p>
      {isWindows() && (
        <LockHolderList
          ctx={ctx}
          path={path}
          deleting={retrying}
          armed={armed}
          onArm={setArmed}
          onCleared={onCleared}
          onGone={onCleared}
        />
      )}
    </div>
  )
}

const stillLeft = (ctx: Ctx, path: string, reason: string) =>
  Effect.logWarning('Could not delete a leftover worktree folder', { path, reason }).pipe(
    Effect.as(Option.some(leftoverOf(ctx, path, reason)))
  )

const leftoverOf = (ctx: Ctx, path: string, reason: string): ArchiveLeftover => ({
  summary: summaryText(),
  retry: callHost(ctx, DeleteLeftover, { path }).pipe(
    Effect.andThen(Effect.succeedNone),
    Effect.catch((error) =>
      error._tag === 'LedgerStateChanged'
        ? Effect.succeedNone
        : stillLeft(ctx, path, failureReason(error))
    ),
    Effect.catchDefect((defect) =>
      stillLeft(ctx, path, defect instanceof Error ? defect.message : String(defect))
    )
  ),
  renderDetails: (props) => <LeftoverDetails ctx={ctx} path={path} reason={reason} {...props} />
})

const findLeftover = (ctx: Ctx, path: string) =>
  followHost(ctx, WatchWorktrees, {}).pipe(
    Stream.runHead,
    Effect.map((head) =>
      Option.flatten(head).pipe(
        Option.flatMap((entries) =>
          Option.fromNullishOr(entries.find((entry) => entry.info.path === path))
        ),
        Option.flatMap((entry) =>
          entry.state._tag === 'Leftover'
            ? Option.some(leftoverOf(ctx, path, entry.state.reason))
            : Option.none()
        )
      )
    ),
    Effect.timeout(CHECK_TIMEOUT),
    Effect.catchCause((cause) =>
      Effect.logWarning('Could not check an archived thread for a leftover folder', {
        path,
        cause
      }).pipe(Effect.as(Option.none<ArchiveLeftover>()))
    )
  )

/**
 * The {@link ArchiveCheck} that reports a worktree folder still on disk after its thread was
 * archived, with its `Leftover` reason and, on Windows, the programs holding it. While it watches a
 * folder, and after it reported one, that folder gets no leftover toast. `ctx` is the `worktrees`
 * renderer entry.
 */
export const makeArchiveCheck = (ctx: Ctx): ArchiveCheck => ({
  watch: ({ worktreePath }) =>
    Effect.sync(() => {
      claimLeftover(worktreePath)
      return (archived: boolean) =>
        (archived ? findLeftover(ctx, worktreePath) : Effect.succeedNone).pipe(
          Effect.tap((found) =>
            Effect.sync(() => {
              if (Option.isNone(found)) releaseLeftover(worktreePath)
            })
          )
        )
    })
})
