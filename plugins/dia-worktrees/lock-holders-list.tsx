// @effect-diagnostics asyncFunction:off -- React callbacks await Effect.runPromise; components hold no Effect runtime.
import type { PluginServices } from '@dia/plugin'
import { Button, CardFact, CardFacts, CardFooter, callHost, Skeleton } from '@dia/renderer-plugin'
import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Cause, Duration, Effect, Fiber, Option, Result, Schema } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  EndLockHolder,
  FindLockHolders,
  type HoldKind,
  LedgerStateChanged,
  type LockHolder,
  type LockHolderNotEnded,
  type LockHolders
} from './calls'

/** True when the renderer runs on Windows, the only platform the lock lookup supports. */
export const isWindows = (): boolean =>
  typeof navigator !== 'undefined' && /^win/i.test(navigator.platform)

/** How long an armed End button shows Confirm before it reverts to End. */
export const CONFIRM_TIMEOUT = Duration.seconds(5)

type Lookup =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Found'; readonly found: LockHolders }
  | { readonly _tag: 'Failed'; readonly reason: string }
  | { readonly _tag: 'Gone' }

/** The text to show for a failed worktree call: its `reason` when it has one, else its message. */
export const failureReason = (
  failure: { readonly message: string } | { readonly reason: string }
) => ('reason' in failure ? failure.reason : failure.message)

const lookupOf = (
  result: AsyncResult.AsyncResult<LockHolders, LedgerStateChanged | { readonly message: string }>
): Lookup =>
  AsyncResult.match(result, {
    onInitial: () => ({ _tag: 'Loading' }),
    onFailure: ({ cause }) =>
      Option.match(Cause.findErrorOption(cause), {
        onNone: () => ({
          _tag: 'Failed',
          reason: Cause.prettyErrors(cause)[0]?.message ?? 'The lookup stopped unexpectedly'
        }),
        onSome: (failure) =>
          Schema.is(LedgerStateChanged)(failure)
            ? { _tag: 'Gone' }
            : { _tag: 'Failed', reason: failureReason(failure) }
      }),
    onSuccess: ({ value, waiting }) =>
      waiting ? { _tag: 'Loading' } : { _tag: 'Found', found: value }
  })

const HOLD_LABEL: Record<HoldKind, string> = {
  CurrentFolder: 'Current folder',
  OpenFile: 'Has a file open'
}

const notEndedMessage = (error: LockHolderNotEnded): string => {
  if (error.reason === 'NotEndable') return 'This list is out of date.'
  if (error.reason === 'WindowsRefused') return `Windows refused: ${error.detail ?? ''}`
  return `Could not end the program: ${error.detail ?? ''}`
}

const endWarning = (holder: LockHolder): string =>
  holder.name.toLowerCase() === 'explorer.exe'
    ? 'Ending it closes the taskbar and every File Explorer window. Windows starts it again.'
    : 'Ending it loses unsaved work in it.'

function LookAgain({
  children,
  onClick
}: {
  readonly children: ReactNode
  readonly onClick: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-related">
      {children}
      <Button variant="outline" onClick={onClick}>
        Look again
      </Button>
    </div>
  )
}

function EndButton({
  holder,
  armed,
  ending,
  disabled,
  onArm,
  onDisarm,
  onConfirm
}: {
  readonly holder: LockHolder
  readonly armed: boolean
  readonly ending: boolean
  readonly disabled: boolean
  readonly onArm: () => void
  readonly onDisarm: () => void
  readonly onConfirm: () => void
}) {
  return (
    <Button
      {...(armed ? { color: 'destructive' as const } : { variant: 'outline' as const })}
      className="min-w-20"
      disabled={disabled}
      aria-label={armed ? `End ${holder.name} (PID ${holder.pid})` : undefined}
      onClick={armed ? onConfirm : onArm}
      onBlur={armed ? onDisarm : undefined}
    >
      {armed ? 'Confirm' : ending ? 'Ending…' : 'End'}
    </Button>
  )
}

function HolderFacts({
  holder,
  armed,
  error,
  action
}: {
  readonly holder: LockHolder
  readonly armed: boolean
  readonly error: string | undefined
  readonly action: ReactNode
}) {
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-related">
        <CardFacts className="min-w-0 flex-1 flex-wrap">
          <CardFact label="Program" className="font-mono text-sm">
            {holder.name}
          </CardFact>
          <CardFact label="Process ID" className="text-muted-foreground tabular-nums">
            {`PID ${holder.pid}`}
          </CardFact>
          <CardFact label="Holds" className="basis-full text-muted-foreground">
            {armed ? endWarning(holder) : holder.holds.map((hold) => HOLD_LABEL[hold]).join(', ')}
          </CardFact>
        </CardFacts>
        {action}
      </div>
      {error === undefined ? null : (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

/**
 * The programs holding the folder `path` of a `Leftover` worktree, each not part of dia with an End
 * button that arms into Confirm and ends it on the second press. Calls `onCleared` once an End
 * leaves no program, and `onGone` when the row is no longer `Leftover`. The caller owns `armed`, the
 * PID whose button shows Confirm, so that it can disarm on Escape. Shows that the files are being
 * deleted while `deleting` is true. Remount it (a new `key`) for a fresh lookup. Render it only on
 * Windows. `ctx` is the `worktrees` renderer entry.
 */
export function LockHolderList({
  ctx,
  path,
  deleting,
  armed,
  onArm,
  onCleared,
  onGone
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly path: string
  readonly deleting: boolean
  readonly armed: number | undefined
  readonly onArm: (pid: number | undefined) => void
  readonly onCleared: () => void
  readonly onGone: () => void
}) {
  const holdersAtom = useMemo(
    () =>
      Atom.make(
        callHost(ctx, FindLockHolders, { path }).pipe(
          Effect.tap((found) =>
            Effect.logInfo('Looked up the programs holding a worktree folder', {
              path,
              holders: found.holders.length
            })
          )
        )
      ),
    [ctx, path]
  )
  const reload = useAtomRefresh(holdersAtom)
  const lookup = lookupOf(useAtomValue(holdersAtom))
  const [ending, setEnding] = useState<number | undefined>(undefined)
  const retryWhenClear = useRef(false)
  const [error, setError] = useState<{ readonly pid: number; readonly message: string }>()

  useEffect(() => {
    if (lookup._tag === 'Gone') onGone()
  }, [lookup._tag, onGone])

  useEffect(() => {
    if (armed === undefined) return
    const disarm = Effect.runFork(
      Effect.sleep(CONFIRM_TIMEOUT).pipe(Effect.andThen(Effect.sync(() => onArm(undefined))))
    )
    return () => {
      Effect.runFork(Fiber.interrupt(disarm))
    }
  }, [armed, onArm])

  const noHoldersLeft = lookup._tag === 'Found' && lookup.found.holders.length === 0
  useEffect(() => {
    if (!retryWhenClear.current || !noHoldersLeft) return
    retryWhenClear.current = false
    onCleared()
  })

  const end = async (holder: LockHolder) => {
    onArm(undefined)
    setEnding(holder.pid)
    setError(undefined)
    try {
      const result = await Effect.runPromise(
        Effect.result(
          callHost(ctx, EndLockHolder, { path, pid: holder.pid, startedAt: holder.startedAt })
        )
      )
      if (Result.isSuccess(result)) {
        retryWhenClear.current = true
        reload()
        return
      }
      const failure = result.failure
      if (failure._tag === 'LedgerStateChanged') {
        onGone()
        return
      }
      const message =
        failure._tag === 'LockHolderNotEnded' ? notEndedMessage(failure) : failure.message
      setError({ pid: holder.pid, message })
      reload()
    } finally {
      setEnding(undefined)
    }
  }

  return (
    <>
      {lookup._tag === 'Loading' || deleting ? (
        <div className="flex flex-col gap-related" aria-busy="true">
          <p className="text-muted-foreground text-xs">
            {deleting ? 'Deleting the files…' : 'Looking for programs using this folder…'}
          </p>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : null}
      {lookup._tag === 'Failed' ? (
        <LookAgain onClick={reload}>
          <p className="text-destructive text-xs">
            Could not look up programs: <span className="font-mono">{lookup.reason}</span>
          </p>
        </LookAgain>
      ) : null}
      {noHoldersLeft && !deleting ? (
        <LookAgain onClick={reload}>
          <p className="text-muted-foreground text-xs">
            No program dia can see is using this folder. A program running as administrator may hold
            it.
          </p>
        </LookAgain>
      ) : null}
      {lookup._tag === 'Found' && lookup.found.holders.length > 0 && !deleting ? (
        <ul aria-label="Programs using this folder" className="flex flex-col gap-related">
          {lookup.found.holders.map((holder) => (
            <HolderFacts
              key={holder.pid}
              holder={holder}
              armed={armed === holder.pid}
              error={error?.pid === holder.pid ? error.message : undefined}
              action={
                holder.partOfDia ? (
                  <span className="text-muted-foreground text-xs">Part of dia</span>
                ) : (
                  <EndButton
                    holder={holder}
                    armed={armed === holder.pid}
                    ending={ending === holder.pid}
                    disabled={ending !== undefined}
                    onArm={() => onArm(holder.pid)}
                    onDisarm={() => onArm(undefined)}
                    onConfirm={() => void end(holder)}
                  />
                )
              }
            />
          ))}
        </ul>
      ) : null}
      {lookup._tag === 'Found' && !lookup.found.complete ? (
        <CardFooter>Some programs may be missing from this list.</CardFooter>
      ) : null}
    </>
  )
}
