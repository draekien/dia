// @effect-diagnostics asyncFunction:off -- React callbacks await Effect.runPromise; components hold no Effect runtime.
import type { PluginServices } from '@dia/plugin'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  callHost,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  List,
  ListRow,
  ListRowAction,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  Skeleton,
  toast
} from '@dia/renderer-plugin'
import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Cause, Effect, Option, Result, Schema } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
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
    ? 'This closes the taskbar and every File Explorer window. Windows starts it again.'
    : 'Unsaved work in it is lost.'

function LookAgain({
  children,
  onClick
}: {
  readonly children: ReactNode
  readonly onClick: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      {children}
      <Button size="sm" variant="outline" onClick={onClick}>
        Look again
      </Button>
    </div>
  )
}

function HolderRow({
  holder,
  error,
  ending,
  disabled,
  onEnd
}: {
  readonly holder: LockHolder
  readonly error: string | undefined
  readonly ending: boolean
  readonly disabled: boolean
  readonly onEnd: () => void
}) {
  return (
    <ListRow value={String(holder.pid)}>
      <ListRowLink render={<div />}>
        <ListRowSubject>
          <ListRowName className="font-mono">{holder.name}</ListRowName>
        </ListRowSubject>
        <ListRowFact className="tabular-nums">PID {holder.pid}</ListRowFact>
        <ListRowFact className="text-ink-muted">
          {holder.holds.map((hold) => HOLD_LABEL[hold]).join(', ')}
        </ListRowFact>
      </ListRowLink>
      <ListRowAction>
        {holder.partOfDia ? (
          <span className="text-sm text-ink-muted">Part of dia</span>
        ) : (
          <Button size="sm" variant="outline" disabled={disabled} onClick={onEnd}>
            {ending ? 'Ending…' : 'End process'}
          </Button>
        )}
      </ListRowAction>
      {error === undefined ? null : (
        <p className="col-span-full pb-2 text-sm text-error" role="alert">
          {error}
        </p>
      )}
    </ListRow>
  )
}

/**
 * Lists the programs holding the folder of the `Leftover` worktree `entry`, and offers to end each
 * one that is not part of dia, then deletes the files again. Render it after Delete files failed
 * because the file system rejected the delete; it closes itself through `onClose` once the files
 * are deleted or the row leaves `Leftover`. `ctx` is the `worktrees` renderer entry.
 */
export function LockHoldersDialog({
  ctx,
  entry,
  onClose
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly entry: LedgerEntry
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
  const [confirming, setConfirming] = useState<LockHolder | undefined>(undefined)
  const [busy, setBusy] = useState<'deleting' | number | undefined>(undefined)
  const [errors, setErrors] = useState<ReadonlyMap<number, string>>(new Map())

  useEffect(() => {
    if (lookup._tag === 'Gone') onClose()
  }, [lookup._tag, onClose])

  const deleteAgain = async () => {
    const result = await Effect.runPromise(Effect.result(callHost(ctx, DeleteLeftover, { path })))
    if (Result.isSuccess(result)) {
      onClose()
      return
    }
    const failure = result.failure
    if (failure._tag === 'LeftoverNotDeleted') {
      reload()
      return
    }
    onClose()
    if (failure._tag === 'LedgerStateChanged') return
    toast.add({
      title: `Could not delete the files of ${entry.info.branch}`,
      description:
        'reason' in failure ? <span className="font-mono">{failure.reason}</span> : failure.message,
      type: 'error'
    })
  }

  const runDeleteAgain = async () => {
    setBusy('deleting')
    await deleteAgain().finally(() => setBusy(undefined))
  }

  const end = async (holder: LockHolder) => {
    setConfirming(undefined)
    setBusy(holder.pid)
    setErrors((current) => {
      const next = new Map(current)
      next.delete(holder.pid)
      return next
    })
    const result = await Effect.runPromise(
      Effect.result(
        callHost(ctx, EndLockHolder, { path, pid: holder.pid, startedAt: holder.startedAt })
      )
    )
    try {
      if (Result.isSuccess(result)) {
        await deleteAgain()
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
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Programs using <span className="font-mono">{entry.info.branch}</span>
            </DialogTitle>
            <DialogDescription>
              dia could not delete <span className="font-mono break-all">{path}</span>.
            </DialogDescription>
          </DialogHeader>
          {lookup._tag === 'Loading' ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <p className="text-sm text-ink-muted">Looking for programs using this folder…</p>
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : null}
          {lookup._tag === 'Failed' ? (
            <LookAgain onClick={reload}>
              <p className="text-sm text-error">
                Could not look up programs: <span className="font-mono">{lookup.reason}</span>
              </p>
            </LookAgain>
          ) : null}
          {lookup._tag === 'Found' && lookup.found.holders.length === 0 ? (
            <LookAgain onClick={reload}>
              <p className="text-sm text-ink-muted">
                No program dia can see is using this folder. A program running as administrator may
                hold it.
              </p>
            </LookAgain>
          ) : null}
          {lookup._tag === 'Found' && lookup.found.holders.length > 0 ? (
            <div className="flex flex-col gap-2">
              <List aria-label="Programs using this folder">
                {lookup.found.holders.map((holder) => (
                  <HolderRow
                    key={holder.pid}
                    holder={holder}
                    error={errors.get(holder.pid)}
                    ending={busy === holder.pid}
                    disabled={busy !== undefined}
                    onEnd={() => setConfirming(holder)}
                  />
                ))}
              </List>
              {lookup.found.complete ? null : (
                <p className="text-sm text-ink-muted">
                  Some programs may be missing from this list.
                </p>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button disabled={busy !== undefined} onClick={() => void runDeleteAgain()}>
              {busy === 'deleting' ? 'Deleting…' : 'Delete files again'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirming === undefined ? null : (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(undefined)
          }}
        >
          <AlertDialogContent className="sm:max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>
                End <span className="font-mono">{confirming.name}</span> (PID {confirming.pid})?
              </AlertDialogTitle>
              <AlertDialogDescription>{endWarning(confirming)}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button variant="destructive" onClick={() => void end(confirming)}>
                End process
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}
