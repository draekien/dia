import { Workspace } from '@dia/plugin'
import { Schema } from 'effect'

export {
  AGENT_NAME_MAX_LENGTH,
  AgentItem,
  AgentName,
  CreateTabRequest,
  DirectoryNotFoundError,
  FirstMessage,
  ImportableSession,
  ImportConflict,
  ImportResolution,
  PaneConfig,
  type PaneId,
  Project,
  ProjectAlreadyRegisteredError,
  ProjectEntry,
  ProjectId,
  ProjectRemoved,
  RegisterProjectError,
  type RegisterProjectRefusal,
  RemovalItem,
  RemovalProgress,
  Removed,
  RemoveFailed,
  Removing,
  removalItemsOf,
  StoredProjectUnreadableError,
  Tab,
  TabNotFoundError,
  TabOwner,
  tabOf,
  UnreadableAgent,
  UnreadableProject,
  UnreadableRow,
  userProjects,
  Workspace,
  WorkspaceProblem,
  WorktreeItem,
  WorktreeStart
} from '@dia/plugin'
export * from './agent-name'

/** The workspace before the user registers any project. */
export const EMPTY_WORKSPACE: Workspace = Workspace.make({
  projects: [],
  visibleTab: null
})

/** An operation named a project that is not registered, or is being removed. */
export class ProjectNotFoundError extends Schema.TaggedError<ProjectNotFoundError>()(
  'ProjectNotFoundError',
  { projectId: Schema.String }
) {}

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

/** A workspace problem could not be listed or resolved; `reason` is the text to show the user. */
export class WorkspaceProblemError extends Schema.TaggedError<WorkspaceProblemError>()(
  'WorkspaceProblemError',
  { reason: Schema.String }
) {}
