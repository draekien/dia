import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button
} from '@dia/renderer-plugin'
import type { Tab } from '@shared/domain/project'
import { Array as Arr } from 'effect'
import { archiveAllInBackground } from './background-retirement'

const threadsText = (count: number): string => (count === 1 ? '1 thread' : `${count} threads`)

const worktreeSentence = (withWorktree: number, total: number): string => {
  if (withWorktree === 0) return 'dia stops these threads.'
  if (withWorktree === total) {
    return 'dia stops these threads and deletes their worktrees, with any uncommitted changes in them:'
  }
  return `dia stops these threads and deletes the worktrees of ${withWorktree} of them, with any uncommitted changes:`
}

interface BulkArchiveDialogProps {
  readonly tabs: Arr.NonEmptyReadonlyArray<Tab>
  /** How many of `tabs` the sidebar's filters hide; above 0 the dialog says so. */
  readonly hidden: number
  readonly onConfirmed: () => void
  readonly onClose: () => void
  /** The element focus returns to when the dialog closes; `null` or a detached element falls back to the dialog's default. */
  readonly returnFocus?: HTMLElement | null
}

/**
 * Confirms archiving `tabs`, a non-empty set of open, unowned tabs of one project, and lists the
 * worktrees that will be deleted with any uncommitted changes. Confirm starts archiving them in the
 * background, then calls `onConfirmed` and `onClose`; a failure is reported by a toast.
 */
export function BulkArchiveDialog({
  tabs,
  hidden,
  onConfirmed,
  onClose,
  returnFocus
}: BulkArchiveDialogProps) {
  const label = `Archive ${threadsText(tabs.length)}`
  const worktrees = tabs.flatMap((tab) => tab.config.worktree ?? [])

  const confirm = () => {
    archiveAllInBackground(
      Arr.map(tabs, (tab) => ({
        paneId: tab.config.paneId,
        name: tab.name,
        worktreePath: tab.config.worktree?.path
      }))
    )
    onConfirmed()
    onClose()
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <AlertDialogContent
        className="sm:max-w-md"
        finalFocus={() => (returnFocus?.isConnected === true ? returnFocus : null)}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{`${label}?`}</AlertDialogTitle>
          <AlertDialogDescription
            render={
              <div className="flex flex-col gap-2">
                <p>{worktreeSentence(worktrees.length, tabs.length)}</p>
                {worktrees.length > 0 && (
                  <ul
                    aria-label="Worktrees to delete"
                    className="flex max-h-32 flex-col overflow-y-auto font-mono text-xs break-all text-foreground"
                  >
                    {worktrees.map((worktree) => (
                      <li key={worktree.path}>{worktree.path}</li>
                    ))}
                  </ul>
                )}
                <p>
                  The threads move to the Archived list, where their transcripts stay readable.
                  Their branches and Claude Code transcripts stay on disk.
                </p>
                {hidden > 0 && (
                  <p>{`This includes ${threadsText(hidden)} hidden by your filters.`}</p>
                )}
              </div>
            }
          />
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={confirm}>{label}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
