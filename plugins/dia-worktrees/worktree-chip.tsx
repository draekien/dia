import { tabOf, useWorkspace } from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import type { WorktreeInfo } from '@shared/domain/pane'
import { Result } from 'effect'

const useThreadTab = (paneId: PaneId) => {
  const workspace = useWorkspace()
  if (workspace === undefined) return undefined
  const found = tabOf(workspace, paneId)
  return Result.isSuccess(found) ? found.success.tab : undefined
}

/**
 * A label naming a thread's worktree `branch`, with the worktree `path` as its tooltip. It is cut
 * off with an ellipsis when its container is too narrow.
 */
export function WorktreeChip({
  worktree
}: {
  readonly worktree: Pick<WorktreeInfo, 'path' | 'branch'>
}) {
  return (
    <span
      title={worktree.path}
      className="truncate rounded-sm border border-border px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
    >
      {worktree.branch}
    </span>
  )
}

/**
 * The {@link WorktreeChip} of the thread `paneId`; nothing while that thread has no worktree or the
 * workspace has not loaded.
 */
export function ThreadWorktreeChip({ paneId }: { readonly paneId: PaneId }) {
  const worktree = useThreadTab(paneId)?.config.worktree
  return worktree === undefined ? null : <WorktreeChip worktree={worktree} />
}

/**
 * {@link ThreadWorktreeChip} for an archived thread only; nothing for an open one, whose chip
 * belongs under its composer.
 */
export function ArchivedThreadWorktreeChip({ paneId }: { readonly paneId: PaneId }) {
  return useThreadTab(paneId)?.archived === true ? <ThreadWorktreeChip paneId={paneId} /> : null
}
