import { Result } from 'effect'
import type { PaneId } from './pane-config'
import { type Project, type Tab, TabNotFoundError, type Workspace } from './project'

/**
 * The project entries of `workspace` that no plugin owns, in workspace order: the projects the user
 * registered, which the thread list and every project picker show (ADR-0081).
 */
export const userProjects = (workspace: Workspace): Workspace['projects'] =>
  workspace.projects.filter((entry) => entry.project.owner === undefined)

/** The tab with `paneId` and the project that holds it. */
export const tabOf = (
  workspace: Workspace,
  paneId: PaneId
): Result.Result<{ readonly project: Project; readonly tab: Tab }, TabNotFoundError> => {
  for (const entry of workspace.projects) {
    const tab = entry.tabs.find((candidate) => candidate.config.paneId === paneId)
    if (tab !== undefined) return Result.succeed({ project: entry.project, tab })
  }
  return Result.fail(new TabNotFoundError({ paneId }))
}
