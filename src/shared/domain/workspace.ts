import { Option, Result } from 'effect'
import { type PathsMoved, relocatePath } from '../plugin/paths-moved'
import type { PaneConfig, PaneId, SessionId } from './pane'
import {
  type AgentName,
  type Project,
  ProjectAlreadyRegisteredError,
  type ProjectEntry,
  type ProjectId,
  ProjectNotFoundError,
  type Tab,
  TabNotFoundError,
  type TabOwner,
  type Workspace
} from './project'

const firstShowableTab = (entry: ProjectEntry | undefined): PaneId | null =>
  entry?.tabs.find((tab) => !tab.archived)?.config.paneId ?? null

const indexOfProject = (workspace: Workspace, projectId: ProjectId): number =>
  workspace.projects.findIndex((entry) => entry.project.projectId === projectId)

const findTab = (workspace: Workspace, paneId: PaneId): Tab | undefined =>
  workspace.projects.flatMap((entry) => entry.tabs).find((tab) => tab.config.paneId === paneId)

const mapTab = (
  workspace: Workspace,
  paneId: PaneId,
  update: (tab: Tab) => Tab
): Result.Result<Workspace, TabNotFoundError> =>
  findTab(workspace, paneId) === undefined
    ? Result.fail(new TabNotFoundError({ paneId }))
    : Result.succeed({
        ...workspace,
        projects: workspace.projects.map((entry) => ({
          ...entry,
          tabs: entry.tabs.map((tab) => (tab.config.paneId === paneId ? update(tab) : tab))
        }))
      })

/**
 * Registers `project` with `tabs`, in their order, at the end of the project order. A tab whose
 * `sessionId` another tab already holds is left out. The visible tab does not change. Succeeds
 * unchanged when a project with the same `projectId` and `directoryKey` is already registered, so
 * a resent request is harmless. Fails when another project has the same `directoryKey`.
 */
export const addProject = (
  workspace: Workspace,
  project: Project,
  tabs: ReadonlyArray<Tab> = []
): Result.Result<Workspace, ProjectAlreadyRegisteredError> => {
  const existing = workspace.projects.find(
    (entry) => entry.project.directoryKey === project.directoryKey
  )
  if (existing === undefined) {
    const heldSessions = new Set(
      workspace.projects.flatMap((entry) => entry.tabs.map((tab) => tab.sessionId))
    )
    const newTabs = tabs.filter(
      (tab) => tab.sessionId === undefined || !heldSessions.has(tab.sessionId)
    )
    return Result.succeed({
      ...workspace,
      projects: [...workspace.projects, { project, tabs: newTabs }]
    })
  }
  return existing.project.projectId === project.projectId
    ? Result.succeed(workspace)
    : Result.fail(new ProjectAlreadyRegisteredError({ directory: project.directory }))
}

/**
 * Moves a project to `toIndex` in the project order. An index past either end moves it to that
 * end.
 */
export const moveProject = (
  workspace: Workspace,
  projectId: ProjectId,
  toIndex: number
): Result.Result<Workspace, ProjectNotFoundError> => {
  const from = indexOfProject(workspace, projectId)
  if (from === -1) return Result.fail(new ProjectNotFoundError({ projectId }))
  const target = Math.min(Math.max(Math.trunc(toIndex), 0), workspace.projects.length - 1)
  const rest = workspace.projects.filter((_, index) => index !== from)
  return Result.succeed({
    ...workspace,
    projects: [...rest.slice(0, target), workspace.projects[from], ...rest.slice(target)]
  })
}

/**
 * Moves `visibleTab` off a project that is about to be removed: to the first non-archived tab of
 * the next project, else of the previous one, else `null`. Unchanged when the visible tab is in
 * another project. Call before closing the project's panes; {@link removeProject} applies it too.
 */
export const moveVisibleTabOff = (
  workspace: Workspace,
  projectId: ProjectId
): Result.Result<Workspace, ProjectNotFoundError> => {
  const index = indexOfProject(workspace, projectId)
  if (index === -1) return Result.fail(new ProjectNotFoundError({ projectId }))
  const visible = workspace.visibleTab
  const holdsVisible = workspace.projects[index].tabs.some((tab) => tab.config.paneId === visible)
  if (!holdsVisible) return Result.succeed(workspace)
  return Result.succeed({
    ...workspace,
    visibleTab:
      firstShowableTab(workspace.projects[index + 1]) ??
      firstShowableTab(workspace.projects[index - 1])
  })
}

/** Drops a project and its tabs, moving `visibleTab` as {@link moveVisibleTabOff} does. */
export const removeProject = (
  workspace: Workspace,
  projectId: ProjectId
): Result.Result<Workspace, ProjectNotFoundError> =>
  Result.map(moveVisibleTabOff(workspace, projectId), (moved) => ({
    ...moved,
    projects: moved.projects.filter((entry) => entry.project.projectId !== projectId)
  }))

/**
 * Appends `tab` to a project and makes it the visible tab. When a tab with the same pane id
 * already exists, only makes that tab visible, so a resent request adds nothing.
 */
export const addTab = (
  workspace: Workspace,
  projectId: ProjectId,
  tab: Tab
): Result.Result<Workspace, ProjectNotFoundError> => {
  if (indexOfProject(workspace, projectId) === -1) {
    return Result.fail(new ProjectNotFoundError({ projectId }))
  }
  const visibleTab = tab.archived ? workspace.visibleTab : tab.config.paneId
  if (findTab(workspace, tab.config.paneId) !== undefined) {
    return Result.succeed({ ...workspace, visibleTab })
  }
  return Result.succeed({
    visibleTab,
    projects: workspace.projects.map((entry) =>
      entry.project.projectId === projectId ? { ...entry, tabs: [...entry.tabs, tab] } : entry
    )
  })
}

/**
 * Appends `tabs`, in their order, to a project. A tab whose `sessionId` a tab of the workspace or
 * an earlier tab of `tabs` already holds is left out, as is one whose pane id a tab already has.
 * The visible tab does not change. Returns `workspace` itself when no tab is added. Fails for an
 * unknown project.
 */
export const addTabs = (
  workspace: Workspace,
  projectId: ProjectId,
  tabs: ReadonlyArray<Tab>
): Result.Result<Workspace, ProjectNotFoundError> => {
  if (indexOfProject(workspace, projectId) === -1) {
    return Result.fail(new ProjectNotFoundError({ projectId }))
  }
  const existing = workspace.projects.flatMap((entry) => entry.tabs)
  const heldSessions = new Set(existing.map((tab) => tab.sessionId))
  const heldPanes = new Set(existing.map((tab) => tab.config.paneId))
  const added: Array<Tab> = []
  for (const tab of tabs) {
    if (heldPanes.has(tab.config.paneId)) continue
    if (tab.sessionId !== undefined && heldSessions.has(tab.sessionId)) continue
    heldPanes.add(tab.config.paneId)
    heldSessions.add(tab.sessionId)
    added.push(tab)
  }
  if (added.length === 0) return Result.succeed(workspace)
  return Result.succeed({
    ...workspace,
    projects: workspace.projects.map((entry) =>
      entry.project.projectId === projectId ? { ...entry, tabs: [...entry.tabs, ...added] } : entry
    )
  })
}

/** Renames the tab with `paneId`. */
export const renameTab = (
  workspace: Workspace,
  paneId: PaneId,
  name: AgentName
): Result.Result<Workspace, TabNotFoundError> =>
  mapTab(workspace, paneId, (tab) => ({ ...tab, name }))

/**
 * Sets the visible tab; `null` shows no tab. An archived tab can be visible. Fails for a pane id
 * that no tab has.
 */
export const selectTab = (
  workspace: Workspace,
  paneId: PaneId | null
): Result.Result<Workspace, TabNotFoundError> => {
  if (paneId === null) return Result.succeed({ ...workspace, visibleTab: null })
  return findTab(workspace, paneId) === undefined
    ? Result.fail(new TabNotFoundError({ paneId }))
    : Result.succeed({ ...workspace, visibleTab: paneId })
}

/**
 * Archives the tab with `paneId`: marks it archived. Its `config` is kept: `config.cwd` because
 * the agent harness finds the tab's transcripts by it, and `config.worktree` so that
 * {@link unarchiveTab} can restore the worktree from its branch. The visible tab is unchanged, so
 * an archived tab on screen stays on screen.
 */
export const archiveTab = (
  workspace: Workspace,
  paneId: PaneId
): Result.Result<Workspace, TabNotFoundError> =>
  mapTab(workspace, paneId, (tab) => ({ ...tab, archived: true }))

/**
 * Unarchives the tab with `paneId`: marks it not archived. The visible tab is unchanged. Fails
 * for a pane id that no tab has.
 */
export const unarchiveTab = (
  workspace: Workspace,
  paneId: PaneId
): Result.Result<Workspace, TabNotFoundError> =>
  mapTab(workspace, paneId, (tab) => ({ ...tab, archived: false }))

/**
 * Drops the tab with `paneId`. When it is the visible tab, the first non-archived tab of its
 * project becomes visible, else the first non-archived tab of any project, else none.
 */
export const deleteTab = (
  workspace: Workspace,
  paneId: PaneId
): Result.Result<Workspace, TabNotFoundError> => {
  const own = workspace.projects.findIndex((entry) =>
    entry.tabs.some((tab) => tab.config.paneId === paneId)
  )
  if (own === -1) return Result.fail(new TabNotFoundError({ paneId }))
  const projects = workspace.projects.map((entry) => ({
    ...entry,
    tabs: entry.tabs.filter((tab) => tab.config.paneId !== paneId)
  }))
  if (workspace.visibleTab !== paneId) return Result.succeed({ ...workspace, projects })
  return Result.succeed(
    withDefaultVisibleTab({ projects, visibleTab: firstShowableTab(projects[own]) })
  )
}

/** Replaces fields of a tab's config. The pane id and the backend cannot change. */
export const updateTabConfig = (
  workspace: Workspace,
  paneId: PaneId,
  patch: Partial<Omit<PaneConfig, 'paneId' | 'backend'>>
): Result.Result<Workspace, TabNotFoundError> =>
  mapTab(workspace, paneId, (tab) => ({ ...tab, config: { ...tab.config, ...patch, paneId } }))

/** Stores the agent session a tab resumes from, or removes it when `sessionId` is none. */
export const recordSession = (
  workspace: Workspace,
  paneId: PaneId,
  sessionId: Option.Option<SessionId>
): Result.Result<Workspace, TabNotFoundError> =>
  mapTab(workspace, paneId, ({ sessionId: _previous, ...tab }) =>
    Option.match(sessionId, {
      onNone: () => tab,
      onSome: (id) => ({ ...tab, sessionId: id })
    })
  )

/**
 * Gives the tab with `paneId` to `owner.plugin` and names it `name`, when the tab has no owner;
 * with `owner.ownsProject`, also gives its project to `owner.plugin` when the project has no
 * owner. Returns `workspace` itself when nothing changes, including when no tab has `paneId`.
 */
export const claimTab = (
  workspace: Workspace,
  paneId: PaneId,
  owner: TabOwner,
  name: AgentName
): Workspace => {
  const found = tabOf(workspace, paneId)
  if (Result.isFailure(found)) return workspace
  const claimsTab = found.success.tab.owner === undefined
  const claimsProject = owner.ownsProject && found.success.project.owner === undefined
  if (!claimsTab && !claimsProject) return workspace
  return {
    ...workspace,
    projects: workspace.projects.map((entry) =>
      entry.project.projectId !== found.success.project.projectId
        ? entry
        : {
            project: claimsProject ? { ...entry.project, owner: owner.plugin } : entry.project,
            tabs: entry.tabs.map((tab) =>
              claimsTab && tab.config.paneId === paneId
                ? { ...tab, owner: owner.plugin, name }
                : tab
            )
          }
    )
  }
}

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

/**
 * The workspace as it is shown after loading: when no tab is visible, the first non-archived tab
 * becomes visible. Unchanged when a tab is visible or there is no tab to show.
 */
export const withDefaultVisibleTab = (workspace: Workspace): Workspace => {
  if (workspace.visibleTab !== null) return workspace
  const first = workspace.projects.flatMap((entry) => entry.tabs).find((tab) => !tab.archived)
    ?.config.paneId
  return first === undefined ? workspace : { ...workspace, visibleTab: first }
}

const movedTab = (tab: Tab, move: PathsMoved): Tab => {
  const cwd = relocatePath(tab.config.cwd, move)
  const worktreePath = Option.flatMap(Option.fromNullishOr(tab.config.worktree), (worktree) =>
    relocatePath(worktree.path, move)
  )
  if (Option.isNone(cwd) && Option.isNone(worktreePath)) return tab
  const worktree = tab.config.worktree
  return {
    ...tab,
    config: {
      ...tab.config,
      cwd: Option.getOrElse(cwd, () => tab.config.cwd),
      ...(worktree === undefined
        ? {}
        : { worktree: { ...worktree, path: Option.getOrElse(worktreePath, () => worktree.path) } })
    }
  }
}

/**
 * The workspace after the folder `move.from` moved to `move.to`: each tab's `cwd` and worktree
 * path under `move.from` point under `move.to`. Returns `workspace` itself when no tab changed.
 */
export const movePaths = (workspace: Workspace, move: PathsMoved): Workspace => {
  let changed = false
  const projects = workspace.projects.map((entry) => {
    const tabs = entry.tabs.map((tab) => movedTab(tab, move))
    if (tabs.every((tab, index) => tab === entry.tabs[index])) return entry
    changed = true
    return { ...entry, tabs }
  })
  return changed ? { ...workspace, projects } : workspace
}
