// @effect-diagnostics asyncFunction:off -- React callbacks await Effect.runPromise; components hold no Effect runtime.
import type { PluginServices } from '@dia/plugin'
import {
  Button,
  Card,
  CardDescription,
  CardFact,
  CardFacts,
  CardFooter,
  CardName,
  CardSubject,
  callHost,
  Popover,
  PopoverContent,
  Skeleton,
  toast
} from '@dia/renderer-plugin'
import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Cause, Duration, Effect, Fiber, Option, Result, Schema } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import {
  DeleteLeftover,
  EndLockHolder,
  FindLockHolders,
  type HoldKind,
  type LedgerEntry,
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

const failureReason = (failure: { readonly message: string } | { readonly reason: string }) =>
  'reason' in failure ? failure.reason : failure.message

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
      <Button size="sm" variant="outline" onClick={onClick}>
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
      size="sm"
      variant={armed ? 'destructive' : 'outline'}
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
        <p className="text-error text-xs" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

/**
 * A popover card, opened below `anchor`, listing the programs holding the folder of the `Leftover`
 * worktree `entry`. Each program that is not part of dia has an End button that arms into Confirm
 * and ends it on the second press; once no program is left, the popover deletes the files again.
 * Mount it after Delete files failed because the file system rejected the delete, and remount it
 * (a new `key`) for a fresh lookup. It calls `onClose` when dismissed, once the files are deleted,
 * or when the row leaves `Leftover`. `ctx` is the `worktrees` renderer entry.
 */
export function LockHoldersPopover({
  ctx,
  entry,
  anchor,
  onClose
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly entry: LedgerEntry
  readonly anchor: RefObject<HTMLElement | null>
  readonly onClose: () => void
}) {
  const path = entry.info.path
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
  const [armed, setArmed] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState<number | 'deleting' | undefined>(undefined)
  const retryWhenClear = useRef(false)
  const [errors, setErrors] = useState<ReadonlyMap<number, string>>(new Map())

  useEffect(() => {
    if (lookup._tag === 'Gone' || entry.state._tag !== 'Leftover') onClose()
  }, [lookup._tag, entry.state._tag, onClose])

  useEffect(() => {
    if (armed === undefined) return
    const disarm = Effect.runFork(
      Effect.sleep(CONFIRM_TIMEOUT).pipe(Effect.andThen(Effect.sync(() => setArmed(undefined))))
    )
    return () => {
      Effect.runFork(Fiber.interrupt(disarm))
    }
  }, [armed])

  const deleteAgain = async () => {
    setBusy('deleting')
    const result = await Effect.runPromise(
      Effect.result(callHost(ctx, DeleteLeftover, { path }))
    ).finally(() => setBusy(undefined))
    if (Result.isSuccess(result)) {
      onClose()
      return
    }
    const failure = result.failure
    if (failure._tag === 'LeftoverNotDeleted') return
    onClose()
    if (failure._tag === 'LedgerStateChanged') return
    toast.add({
      title: `Could not delete the files of ${entry.info.branch}`,
      description:
        'reason' in failure ? <span className="font-mono">{failure.reason}</span> : failure.message,
      type: 'error'
    })
  }

  const noHoldersLeft = lookup._tag === 'Found' && lookup.found.holders.length === 0
  useEffect(() => {
    if (!retryWhenClear.current || !noHoldersLeft) return
    retryWhenClear.current = false
    void deleteAgain()
  })

  const end = async (holder: LockHolder) => {
    setArmed(undefined)
    setBusy(holder.pid)
    setErrors((current) => {
      const next = new Map(current)
      next.delete(holder.pid)
      return next
    })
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
        onClose()
        return
      }
      const message =
        failure._tag === 'LockHolderNotEnded' ? notEndedMessage(failure) : failure.message
      setErrors((current) => new Map(current).set(holder.pid, message))
      reload()
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <Popover
      open
      onOpenChange={(open, details) => {
        if (open) return
        if (details.reason === 'escape-key' && armed !== undefined) {
          details.cancel()
          setArmed(undefined)
          return
        }
        onClose()
      }}
    >
      <PopoverContent
        anchor={anchor}
        align="end"
        className="w-96 rounded-lg border-0 bg-transparent p-0"
      >
        <Card>
          <CardSubject>
            <CardName>
              Programs using <span className="font-mono text-sm">{entry.info.branch}</span>
            </CardName>
            <CardDescription>dia could not delete the folder while these run.</CardDescription>
          </CardSubject>
          {lookup._tag === 'Loading' || busy === 'deleting' ? (
            <div className="flex flex-col gap-related" aria-busy="true">
              <p className="text-muted-foreground text-xs">
                {busy === 'deleting'
                  ? 'Deleting the files…'
                  : 'Looking for programs using this folder…'}
              </p>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : null}
          {lookup._tag === 'Failed' ? (
            <LookAgain onClick={reload}>
              <p className="text-error text-xs">
                Could not look up programs: <span className="font-mono">{lookup.reason}</span>
              </p>
            </LookAgain>
          ) : null}
          {noHoldersLeft && busy !== 'deleting' ? (
            <LookAgain onClick={reload}>
              <p className="text-muted-foreground text-xs">
                No program dia can see is using this folder. A program running as administrator may
                hold it.
              </p>
            </LookAgain>
          ) : null}
          {lookup._tag === 'Found' && lookup.found.holders.length > 0 && busy !== 'deleting' ? (
            <ul aria-label="Programs using this folder" className="flex flex-col gap-related">
              {lookup.found.holders.map((holder) => (
                <HolderFacts
                  key={holder.pid}
                  holder={holder}
                  armed={armed === holder.pid}
                  error={errors.get(holder.pid)}
                  action={
                    holder.partOfDia ? (
                      <span className="text-muted-foreground text-xs">Part of dia</span>
                    ) : (
                      <EndButton
                        holder={holder}
                        armed={armed === holder.pid}
                        ending={busy === holder.pid}
                        disabled={busy !== undefined}
                        onArm={() => setArmed(holder.pid)}
                        onDisarm={() => setArmed(undefined)}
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
        </Card>
      </PopoverContent>
    </Popover>
  )
}
