import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Spinner
} from '@dia/renderer-plugin'
import type { ClaudePluginChange, Scope, SessionsReloaded } from '@dia-plugin/dia-claude-code/calls'
import { type PluginChange, useReload } from './hooks/use-claude-plugins'
import { OptionsDialog } from './options-dialog'

const worktreeNote = (scope: Scope | undefined): string | undefined => {
  switch (scope) {
    case 'project':
      return 'Commit .claude/settings.json to use this change in worktrees.'
    case 'local':
      return 'Add .claude/settings.local.json to .worktreeinclude to use this change in worktrees.'
    default:
      return undefined
  }
}

const subjectOf = (change: ClaudePluginChange): string => {
  switch (change._tag) {
    case 'AddMarketplace':
      return change.source
    case 'RefreshMarketplace':
    case 'RemoveMarketplace':
      return change.name
    default:
      return change.plugin
  }
}

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

const reloadSummary = ({ reloaded, failed, pluginErrors }: SessionsReloaded): string =>
  [
    reloaded + failed === 0
      ? 'No threads were running.'
      : `Reloaded ${counted(reloaded, 'thread')}.`,
    failed === 0 ? '' : `${failed} did not reload.`,
    pluginErrors === 0 ? '' : `Claude Code reported ${counted(pluginErrors, 'plugin error')}.`,
    'Threads opened before the Claude Code adapter was last reloaded are not reached.'
  ]
    .filter((sentence) => sentence !== '')
    .join(' ')

function ReloadThreads() {
  const { state, reload } = useReload()
  if (state === undefined) return null

  return (
    <div className="flex flex-col items-start gap-1 text-xs">
      <Button size="sm" variant="outline" loading={state._tag === 'Running'} onClick={reload}>
        Reload running threads
      </Button>
      <div role="status" className="empty:hidden">
        {state._tag === 'Done' ? (
          <p className="text-muted-foreground">{reloadSummary(state.result)}</p>
        ) : null}
        {state._tag === 'Failed' ? (
          <p className="break-words whitespace-pre-wrap text-destructive">{state.message}</p>
        ) : null}
      </div>
    </div>
  )
}

/**
 * How the latest change ended (progress, result, worktree note, or a command to approve), the
 * offer to reload running threads, and the open options form. Render it once on each tab that makes
 * changes.
 */
export function ChangeStatus({ change }: { readonly change: PluginChange }) {
  const { state, run, dismiss } = change
  const note = state._tag === 'Done' ? worktreeNote(state.written) : undefined

  return (
    <>
      <div role="status" className="flex flex-col gap-1 text-xs empty:hidden">
        {state._tag === 'Running' ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            Working on {subjectOf(state.change)}…
          </p>
        ) : null}
        {state._tag === 'Done' ? (
          <p className="break-words whitespace-pre-wrap">{state.message}</p>
        ) : null}
        {note === undefined ? null : <p className="text-muted-foreground">{note}</p>}
        {state._tag === 'Failed' ? (
          <p className="max-h-32 overflow-y-auto break-words whitespace-pre-wrap text-destructive">
            {state.message}
          </p>
        ) : null}
      </div>
      <ReloadThreads />
      <OptionsDialog />
      <AlertDialog
        open={state._tag === 'NeedsApproval'}
        onOpenChange={(open) => (open ? undefined : dismiss())}
      >
        {state._tag === 'NeedsApproval' ? (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Run this command to {state.approved._tag === 'Update' ? 'update' : 'install'}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                The marketplace {state.approved._tag === 'Update' ? 'updates' : 'installs'}{' '}
                {subjectOf(state.approved)} by running a command on this computer with your
                permissions. Run it only if you trust the marketplace.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
              {state.command}
            </pre>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => run(state.approved)}>Run command</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  )
}
