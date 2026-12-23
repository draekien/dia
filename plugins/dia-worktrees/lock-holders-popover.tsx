import type { PluginServices } from '@dia/plugin'
import {
  Card,
  CardDescription,
  CardName,
  CardSubject,
  Popover,
  PopoverContent
} from '@dia/renderer-plugin'
import { type RefObject, useEffect, useState } from 'react'
import type { LedgerEntry } from './calls'
import { LockHolderList } from './lock-holders-list'

/**
 * A popover card, opened below `anchor`, listing the programs holding the folder of the `Leftover`
 * worktree `entry`. Each program that is not part of dia has an End button that arms into Confirm
 * and ends it on the second press; once no program is left, it calls `onDeleteAgain`, and shows
 * that the files are being deleted while `deleting` is true. Mount it after Delete files failed
 * because the file system rejected the delete, and remount it (a new `key`) for a fresh lookup. It
 * calls `onClose` when dismissed or when the row leaves `Leftover`. `ctx` is the `worktrees`
 * renderer entry.
 */
export function LockHoldersPopover({
  ctx,
  entry,
  anchor,
  deleting,
  onDeleteAgain,
  onClose
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly entry: LedgerEntry
  readonly anchor: RefObject<HTMLElement | null>
  readonly deleting: boolean
  readonly onDeleteAgain: () => void
  readonly onClose: () => void
}) {
  const [armed, setArmed] = useState<number | undefined>(undefined)

  useEffect(() => {
    if (entry.state._tag !== 'Leftover') onClose()
  }, [entry.state._tag, onClose])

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
          <LockHolderList
            ctx={ctx}
            path={entry.info.path}
            deleting={deleting}
            armed={armed}
            onArm={setArmed}
            onCleared={onDeleteAgain}
            onGone={onClose}
          />
        </Card>
      </PopoverContent>
    </Popover>
  )
}
