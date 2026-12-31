import { Uuid } from '@dia/plugin'
import { PermissionMode, SessionId, ThinkingLevel } from '@dia-plugin/dia-agent-adapters/session'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'
import {
  AgentName,
  CreateTabRequest,
  ImportableSession,
  ImportResolution,
  ProjectId,
  ProjectNotFoundError,
  RegisterProjectError,
  RemovalProgress,
  UnreadableRow,
  Workspace,
  WorkspaceProblem,
  WorkspaceProblemError,
  WorktreeNotRemovedError,
  WorktreeNotRestoredError
} from './workspace'

/** {@link CreateTab} could not start the tab of `paneId`; `reason` says why. */
export class CreateTabFailed extends Schema.TaggedError<CreateTabFailed>()('CreateTabFailed', {
  paneId: Uuid,
  reason: Schema.String
}) {}

/** Starts an agent as a new tab of a project and shows it. */
export const CreateTab = Rpc.make('CreateTab', {
  payload: CreateTabRequest.fields,
  error: CreateTabFailed
})

/** Moves a project to `toIndex` in the project order; an index past either end is that end. */
export const MoveProject = Rpc.make('MoveProject', {
  payload: { projectId: ProjectId, toIndex: Schema.Int }
})

/** Renames the tab of `paneId`. */
export const RenameTab = Rpc.make('RenameTab', { payload: { paneId: Uuid, name: AgentName } })

/** Shows the tab of `paneId`, or no tab for `null`, starting its session when it is not running. */
export const SelectTab = Rpc.make('SelectTab', { payload: { paneId: Schema.NullOr(Uuid) } })

/** Stores a tab's thinking level and applies it from the next turn. */
export const SetThinkingLevel = Rpc.make('SetThinkingLevel', {
  payload: { paneId: Uuid, level: ThinkingLevel }
})

/** Stores a tab's permission mode and applies it at once. */
export const SetPermissionMode = Rpc.make('SetPermissionMode', {
  payload: { paneId: Uuid, mode: PermissionMode }
})

/** Stores a tab's model and makes its next turn use it. */
export const SetModel = Rpc.make('SetModel', {
  payload: { paneId: Uuid, model: Schema.NonEmptyString }
})

/** The workspace as it is now. */
export const GetWorkspace = Rpc.make('GetWorkspace', { payload: {}, success: Workspace })

/** The folder the Add project picker opens in, or `null` when none is set. */
export const GetProjectsFolder = Rpc.make('GetProjectsFolder', {
  payload: {},
  success: Schema.NullOr(Schema.String)
})

/** Stores the folder the Add project picker opens in. */
export const SetProjectsFolder = Rpc.make('SetProjectsFolder', {
  payload: { folder: Schema.NonEmptyString }
})

/** Removes the stored folder of the Add project picker. */
export const ClearProjectsFolder = Rpc.make('ClearProjectsFolder', { payload: {} })

/** Registers `directory` as project `projectId`; registering the same id twice does nothing. */
export const RegisterProject = Rpc.make('RegisterProject', {
  payload: { projectId: ProjectId, directory: Schema.String },
  error: RegisterProjectError
})

/** The conversations of a project's directory that no tab holds, newest first. */
export const ListImportableSessions = Rpc.make('ListImportableSessions', {
  payload: { projectId: ProjectId },
  success: Schema.Array(ImportableSession),
  error: ProjectNotFoundError
})

/** Adds a tab for each importable session in `sessionIds`; returns how many it added. */
export const ImportSessions = Rpc.make('ImportSessions', {
  payload: { projectId: ProjectId, sessionIds: Schema.NonEmptyArray(SessionId) },
  success: Schema.Number,
  error: ProjectNotFoundError
})

/** Removes a project, streaming each step. */
export const RemoveProject = Rpc.make('RemoveProject', {
  payload: { projectId: ProjectId, force: Schema.Boolean },
  success: RemovalProgress,
  error: ProjectNotFoundError,
  stream: true
})

/** Archives a tab; succeeds for a tab that is already gone. */
export const ArchiveTab = Rpc.make('ArchiveTab', {
  payload: { paneId: Uuid },
  error: WorktreeNotRemovedError
})

/** Deletes a tab; succeeds for a tab that is already gone. */
export const DeleteTab = Rpc.make('DeleteTab', {
  payload: { paneId: Uuid },
  error: WorktreeNotRemovedError
})

/** Unarchives a tab; succeeds for a tab that is already gone. */
export const UnarchiveTab = Rpc.make('UnarchiveTab', {
  payload: { paneId: Uuid },
  error: WorktreeNotRestoredError
})

/** Every open workspace problem. */
export const ListWorkspaceProblems = Rpc.make('ListWorkspaceProblems', {
  payload: {},
  success: Schema.Array(WorkspaceProblem),
  error: WorkspaceProblemError
})

/** Deletes a stored row that could not be loaded. */
export const DeleteUnreadableRow = Rpc.make('DeleteUnreadableRow', {
  payload: UnreadableRow.fields,
  error: WorkspaceProblemError
})

/** Imports or discards a tab the `workspace.json` import skipped, for good. */
export const ResolveImportConflict = Rpc.make('ResolveImportConflict', {
  payload: { agentId: Schema.String, resolution: ImportResolution },
  error: WorkspaceProblemError
})

/** The workspace as it is; the first update of {@link FollowWorkspace}. */
export const WorkspaceSnapshot = Schema.TaggedStruct('WorkspaceSnapshot', {
  workspace: Workspace
})
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type

/** The whole workspace after a change; it replaces the one received before. */
export const WorkspaceUpdated = Schema.TaggedStruct('WorkspaceUpdated', { workspace: Workspace })
export type WorkspaceUpdated = typeof WorkspaceUpdated.Type

/** What {@link FollowWorkspace} streams: a {@link WorkspaceSnapshot}, then {@link WorkspaceUpdated}s. */
export const WorkspaceUpdate = Schema.Union([WorkspaceSnapshot, WorkspaceUpdated])
export type WorkspaceUpdate = typeof WorkspaceUpdate.Type

/** Follows the workspace; a resubscription starts again from a snapshot. */
export const FollowWorkspace = Rpc.make('FollowWorkspace', {
  payload: {},
  success: WorkspaceUpdate,
  stream: true
})

/**
 * Follows the open workspace problems, the current list first. While the problems cannot be read it
 * sends nothing, and it sends the list again after the next change that can be read.
 */
export const FollowWorkspaceProblems = Rpc.make('FollowWorkspaceProblems', {
  payload: {},
  success: Schema.Array(WorkspaceProblem),
  stream: true
})

/** What the last save left out, as text to show the user, or `null` when it saved everything. */
export const SaveStatus = Schema.Struct({ problem: Schema.NullOr(Schema.String) })
export type SaveStatus = typeof SaveStatus.Type

/** Follows the {@link SaveStatus} of every save, the current one first. */
export const FollowSaveStatus = Rpc.make('FollowSaveStatus', {
  payload: {},
  success: SaveStatus,
  stream: true
})
