import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Spinner
} from '@dia/renderer-plugin'
import type { ClaudePluginChange, Scope } from '@dia-plugin/dia-claude-code/calls'
import type { PluginChange } from './hooks/use-claude-plugins'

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

/** How the latest change ended: progress, result, worktree note, or a command to approve. */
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
      <AlertDialog
        open={state._tag === 'NeedsApproval'}
        onOpenChange={(open) => (open ? undefined : dismiss())}
      >
        {state._tag === 'NeedsApproval' ? (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Run this command to install?</AlertDialogTitle>
              <AlertDialogDescription>
                The marketplace installs {subjectOf(state.change)} by running a command on this
                computer with your permissions. Run it only if you trust the marketplace.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
              {state.command}
            </pre>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (state.change._tag === 'Install' || state.change._tag === 'Update') {
                    run({ ...state.change, acceptedCommand: state.sha256 })
                  }
                }}
              >
                Run command
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  )
}
