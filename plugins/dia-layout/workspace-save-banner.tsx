import { useServiceAtom } from '@dia/renderer-plugin'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { TriangleAlertIcon } from 'lucide-react'

/**
 * The app-wide strip that tells the user the Host could not save the workspace, or saved a thread
 * without its worktree or session. Empty until the Host reports a problem, and empty again once a
 * save succeeds in full. Place it above the content area, under the account banner.
 */
export function WorkspaceSaveBanner(): React.JSX.Element | null {
  const problem = useServiceAtom(WorkspaceUiKey, (ui) => ui.saveProblem, null)

  if (problem === null) return null

  return (
    <div
      role="alert"
      className="flex min-h-9 shrink-0 items-center gap-2 border-b px-4 py-1.5 text-xs text-foreground"
    >
      <TriangleAlertIcon aria-hidden className="size-3 shrink-0 text-destructive" />
      <span className="min-w-0 break-words">{problem}</span>
    </div>
  )
}
