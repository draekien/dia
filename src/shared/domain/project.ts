import { Schema } from 'effect'
import { Attachment } from './attachment'
import { PaneConfig, SessionId, StartupPermissionMode, ThinkingLevel } from './pane'
import { Uuid } from './uuid'

/** Id of a registered project. Create one with `crypto.randomUUID()` on the client that registers it. */
export const ProjectId = Uuid.pipe(Schema.brand('ProjectId'))
export type ProjectId = typeof ProjectId.Type

/** The most characters an {@link AgentName} has. */
export const AGENT_NAME_MAX_LENGTH = 64

/**
 * The name an agent shows in the overview and the content header. Decode trimmed input: the
 * schema rejects leading or trailing spaces rather than removing them.
 */
export const AgentName = Schema.Trimmed.pipe(
  Schema.check(Schema.isNonEmpty(), Schema.isMaxLength(AGENT_NAME_MAX_LENGTH)),
  Schema.brand('AgentName')
)
export type AgentName = typeof AgentName.Type

/**
 * A directory registered with dia (ADR-0023). `directory` is the path as first registered;
 * `directoryKey` is the comparison key the Host computed for it, so two spellings of one directory
 * cannot both be registered. `isGitRepo` decides whether worktree features apply. `owner`, when
 * present, names the plugin whose own directory this is (dia registered it to hold that plugin's
 * tabs); the thread list leaves such a project out.
 */
export const Project = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.String,
  directoryKey: Schema.String,
  displayName: Schema.String,
  isGitRepo: Schema.Boolean,
  owner: Schema.optional(Schema.String)
})
export type Project = typeof Project.Type

/**
 * One run shown in a project (ADR-0023). Its pane id is `config.paneId`. An `archived` tab is
 * listed in the project's archived list, has no worktree directory and never runs; showing it
 * shows its transcript read-only. It keeps `config.worktree`, so unarchiving it can restore the
 * worktree. A tab without `owner` is a thread, listed in the thread list; `owner` names the plugin
 * that lists the tab instead (`dia-creator` lists its Creator threads).
 */
export const Tab = Schema.Struct({
  name: AgentName,
  config: PaneConfig,
  sessionId: Schema.optional(SessionId),
  archived: Schema.Boolean,
  owner: Schema.optional(Schema.String)
})
export type Tab = typeof Tab.Type

/**
 * Which plugin lists a run's tab instead of the thread list. `ownsProject` is true when the tab's
 * directory is the plugin's own rather than a user project, so the project is left out of the
 * thread list too.
 */
export const TabOwner = Schema.Struct({ plugin: Schema.String, ownsProject: Schema.Boolean })
export type TabOwner = typeof TabOwner.Type

/** A project with its tabs, in the order the overview lists them. */
export const ProjectEntry = Schema.Struct({
  project: Project,
  tabs: Schema.Array(Tab)
})
export type ProjectEntry = typeof ProjectEntry.Type

const paneIdsOf = (projects: ReadonlyArray<ProjectEntry>): ReadonlyArray<string> =>
  projects.flatMap((entry) => entry.tabs.map((tab) => tab.config.paneId))

const hasDuplicates = (values: ReadonlyArray<string>): boolean =>
  new Set(values).size !== values.length

/**
 * Every registered project with its tabs, in the user's project order, and the tab the content
 * area shows. Decoding rejects two projects with one `directoryKey`, two tabs with one pane id,
 * and a `visibleTab` that names no tab. `visibleTab` is `null` while the
 * content area shows no tab. Every field is plain data, so a workspace crosses `contextBridge`
 * unchanged.
 */
export const Workspace = Schema.Struct({
  projects: Schema.Array(ProjectEntry),
  visibleTab: Schema.NullOr(Uuid)
}).check(
  Schema.makeFilter((workspace) =>
    hasDuplicates(workspace.projects.map((entry) => entry.project.directoryKey))
      ? 'two projects share a directory'
      : undefined
  ),
  Schema.makeFilter((workspace) =>
    hasDuplicates(paneIdsOf(workspace.projects)) ? 'two tabs share a pane id' : undefined
  ),
  Schema.makeFilter((workspace) => {
    const paneId = workspace.visibleTab
    if (paneId === null) return undefined
    const tab = workspace.projects
      .flatMap((entry) => entry.tabs)
      .find((candidate) => candidate.config.paneId === paneId)
    return tab === undefined ? 'the visible tab is not in the workspace' : undefined
  })
)
export type Workspace = typeof Workspace.Type

/** The workspace before the user registers any project. */
export const EMPTY_WORKSPACE: Workspace = Workspace.make({
  projects: [],
  visibleTab: null
})

/** `registerProject` refused a directory whose `directoryKey` another project already has. */
export class ProjectAlreadyRegisteredError extends Schema.TaggedError<ProjectAlreadyRegisteredError>()(
  'ProjectAlreadyRegisteredError',
  { directory: Schema.String }
) {}

/** `registerProject` was given a path that is not an existing directory. */
export class DirectoryNotFoundError extends Schema.TaggedError<DirectoryNotFoundError>()(
  'DirectoryNotFoundError',
  { directory: Schema.String }
) {}

/**
 * A project was refused a directory because a stored project that could not be loaded already
 * has its `directoryKey`, or because the stored keys could not be read. The user resolves the
 * stored project under workspace problems first.
 */
export class StoredProjectUnreadableError extends Schema.TaggedError<StoredProjectUnreadableError>()(
  'StoredProjectUnreadableError',
  { directory: Schema.String }
) {}

/** Why `registerProject` refused a directory. */
export const RegisterProjectError = Schema.Union([
  ProjectAlreadyRegisteredError,
  DirectoryNotFoundError,
  StoredProjectUnreadableError
])
export type RegisterProjectError = typeof RegisterProjectError.Type

/**
 * A {@link RegisterProjectError} as plain data (`{ _tag, directory }`), the form in which it
 * crosses `contextBridge` to the renderer. Switch on `_tag`.
 */
export type RegisterProjectRefusal = typeof RegisterProjectError.Encoded

/** An operation named a project that is not registered, or is being removed. */
export class ProjectNotFoundError extends Schema.TaggedError<ProjectNotFoundError>()(
  'ProjectNotFoundError',
  { projectId: Schema.String }
) {}

/**
 * A conversation an agent harness holds for a project's directory that no dia agent holds, as
 * `listImportableSessions` lists it and `importSessions` names it. `title` is the harness's name
 * for it and may be empty; `startedAt` is when it began, in epoch milliseconds.
 */
export const ImportableSession = Schema.Struct({
  sessionId: SessionId,
  title: Schema.String,
  startedAt: Schema.Number
})
export type ImportableSession = typeof ImportableSession.Type

/** An operation named a pane id that no tab has, or whose project is being removed. */
export class TabNotFoundError extends Schema.TaggedError<TabNotFoundError>()('TabNotFoundError', {
  paneId: Schema.String
}) {}

/**
 * Archiving or deleting a tab could not remove its worktree at `path`; `reason` says why. The tab
 * is left as it was, with its session stopped, so the request can be sent again.
 */
export class WorktreeNotRemovedError extends Schema.TaggedError<WorktreeNotRemovedError>()(
  'WorktreeNotRemovedError',
  { paneId: Schema.String, path: Schema.String, reason: Schema.String }
) {}

/**
 * Unarchiving a tab could not restore its working directory; `path` is the worktree path, or the
 * tab's `cwd` for a tab with no worktree, and `reason` says why. The tab stays archived and no
 * event is written, so the request can be sent again.
 */
export class WorktreeNotRestoredError extends Schema.TaggedError<WorktreeNotRestoredError>()(
  'WorktreeNotRestoredError',
  { paneId: Schema.String, path: Schema.String, reason: Schema.String }
) {}

/** `createTab` asked for a worktree in a project that is not a git repo. */
export class WorktreeUnavailableError extends Schema.TaggedError<WorktreeUnavailableError>()(
  'WorktreeUnavailableError',
  { projectId: Schema.String }
) {}

/**
 * How a new thread gets its own git worktree: on a new branch started from `base` (a branch name
 * such as `origin/main`), or from the project's `HEAD` when `base` is null.
 */
export const WorktreeStart = Schema.Struct({ base: Schema.NullOr(Schema.String) })
export type WorktreeStart = typeof WorktreeStart.Type

/** The message a new thread starts with: its text and the files attached to it. */
export const FirstMessage = Schema.Struct({
  text: Schema.String,
  attachments: Schema.Array(Attachment)
})
export type FirstMessage = typeof FirstMessage.Type

/**
 * What `createTab` needs to start an agent in a project. `name` is `null` for a generated name
 * (the worktree slug when `worktree` is set). `worktree` is null to work in the project directory;
 * a worktree is refused for a project that is not a git repo. `firstMessage`, when not null, is
 * sent to the new thread once its tab exists.
 */
export const CreateTabRequest = Schema.Struct({
  projectId: ProjectId,
  paneId: Uuid,
  name: Schema.NullOr(AgentName),
  model: Schema.String,
  backend: Schema.NonEmptyString,
  thinkingLevel: ThinkingLevel,
  permissionMode: StartupPermissionMode,
  worktree: Schema.NullOr(WorktreeStart),
  firstMessage: Schema.NullOr(FirstMessage)
})
export type CreateTabRequest = typeof CreateTabRequest.Type
