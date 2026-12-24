import type { WorktreeInfo } from '@shared/domain/pane'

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
