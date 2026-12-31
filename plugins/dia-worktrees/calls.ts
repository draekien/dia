import { isAbsolutePath } from '@dia/plugin'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { Effect, Schema } from 'effect'
import { Rpc } from 'effect/rpc'
import { WorktreeInfo, WorktreeOwner } from './worktrees'

/** A worktree whose session runs in it now. */
export const Active = Schema.TaggedStruct('Active', {})

/** A released worktree left on disk because `changedFiles` files in it are modified or untracked. */
export const NeedsDecision = Schema.TaggedStruct('NeedsDecision', { changedFiles: Schema.Int })

/** A worktree the user chose to keep; `changedFiles` is the count recorded when it was released. */
export const Kept = Schema.TaggedStruct('Kept', { changedFiles: Schema.Int })

/**
 * A worktree git no longer lists whose directory still holds files that git checked as clean or
 * the user chose to discard; `reason` is the last deletion error.
 */
export const Leftover = Schema.TaggedStruct('Leftover', { reason: Schema.String })

/** A worktree whose directory is gone; its branch is kept. */
export const Removed = Schema.TaggedStruct('Removed', {})

/** Where a worktree stands in the ledger. */
export const LedgerState = Schema.Union([Active, NeedsDecision, Kept, Leftover, Removed])
export type LedgerState = typeof LedgerState.Type

/** One ledger row: the worktree, who it serves, its state, and when the state last changed (epoch ms). */
export const LedgerEntry = Schema.Struct({
  info: WorktreeInfo,
  owner: WorktreeOwner,
  state: LedgerState,
  updatedAt: Schema.Number
})
export type LedgerEntry = typeof LedgerEntry.Type

/**
 * A call needed a worktree in a state it was not in (for example a pane reattached it after the
 * page rendered). `state` is the state the ledger holds now.
 */
export class LedgerStateChanged extends Schema.TaggedError<LedgerStateChanged>()(
  'LedgerStateChanged',
  { path: Schema.String, state: LedgerState }
) {}

/** Streams every ledger row: the current list, then the list after each change. */
export const WatchWorktrees = Rpc.make('WatchWorktrees', {
  payload: {},
  success: Schema.Array(LedgerEntry),
  stream: true
})

/** The file system rejected deleting the files of the `Leftover` worktree at `path`; `reason` says why. */
export class LeftoverNotDeleted extends Schema.TaggedError<LeftoverNotDeleted>()(
  'LeftoverNotDeleted',
  { path: Schema.String, reason: Schema.String }
) {}

/**
 * dia refused to delete the files of the worktree at `path` before trying: the folder is a drive
 * root, is the source repository or contains it, or git still lists it or could not say; `reason`
 * says which.
 */
export class LeftoverDeletionRefused extends Schema.TaggedError<LeftoverDeletionRefused>()(
  'LeftoverDeletionRefused',
  { path: Schema.String, reason: Schema.String }
) {}

/** git refused the forced remove of the worktree at `path` and still lists it; nothing was deleted. */
export class WorktreeNotDiscarded extends Schema.TaggedError<WorktreeNotDiscarded>()(
  'WorktreeNotDiscarded',
  { path: Schema.String, reason: Schema.String }
) {}

/**
 * Force-removes the directory of the `NeedsDecision` or `Kept` worktree at `path`, deleting its
 * modified and untracked files but never its branch, and marks it `Removed`, or `Leftover` when
 * files stay on disk. Fails with {@link LedgerStateChanged} when the row is in any other state,
 * and with {@link WorktreeNotDiscarded}, leaving the row unchanged, when git still lists the
 * worktree.
 */
export const DiscardWorktree = Rpc.make('DiscardWorktree', {
  payload: { path: Schema.String },
  error: Schema.Union([LedgerStateChanged, WorktreeNotDiscarded])
})

/**
 * Deletes the directory of the `Leftover` worktree at `path` and marks it `Removed`. Fails with
 * {@link LedgerStateChanged} when the row is not `Leftover`, with {@link LeftoverNotDeleted} when
 * the file system rejected the delete, and with {@link LeftoverDeletionRefused} when the directory
 * is not safe to delete; the row then stays `Leftover` with that reason.
 */
export const DeleteLeftover = Rpc.make('DeleteLeftover', {
  payload: { path: Schema.String },
  error: Schema.Union([LedgerStateChanged, LeftoverDeletionRefused, LeftoverNotDeleted])
})

/** Why a process counts as a holder: it has a file in the folder open, or the folder is its current directory. */
export const HoldKind = Schema.Literals(['OpenFile', 'CurrentFolder'])
export type HoldKind = typeof HoldKind.Type

/**
 * A process holding a `Leftover` worktree's folder. `startedAt` is its creation time (epoch ms);
 * `partOfDia` is true for dia's main process and its direct children running dia's executable,
 * which cannot be ended.
 */
export const LockHolder = Schema.Struct({
  pid: Schema.Int,
  name: Schema.String,
  startedAt: Schema.Number,
  holds: Schema.NonEmptyArray(HoldKind),
  partOfDia: Schema.Boolean
})
export type LockHolder = typeof LockHolder.Type

/**
 * The holders of a folder, sorted by name. `complete` is false when the lookup did not check every
 * file: it stopped at its time limit, or Restart Manager failed for a batch of files.
 */
export const LockHolders = Schema.Struct({
  holders: Schema.Array(LockHolder),
  complete: Schema.Boolean
})
export type LockHolders = typeof LockHolders.Type

/** The lock lookup could not run: not Windows, PowerShell missing or blocked, or the script failed. */
export class LockLookupFailed extends Schema.TaggedError<LockLookupFailed>()('LockLookupFailed', {
  reason: Schema.String
}) {}

/**
 * dia did not end process `pid`. `NotEndable`: the latest lookup did not report it, or it is part
 * of dia. `WindowsRefused` and `LookupFailed` carry the cause in `detail`.
 */
export class LockHolderNotEnded extends Schema.TaggedError<LockHolderNotEnded>()(
  'LockHolderNotEnded',
  {
    pid: Schema.Int,
    reason: Schema.Literals(['NotEndable', 'WindowsRefused', 'LookupFailed']),
    detail: Schema.optional(Schema.String)
  }
) {}

/**
 * Finds the processes holding the folder of the `Leftover` worktree at `path`. Fails with
 * {@link LedgerStateChanged} when the row is not `Leftover`, and with {@link LockLookupFailed} when
 * the lookup cannot run.
 */
export const FindLockHolders = Rpc.make('FindLockHolders', {
  payload: { path: Schema.String },
  success: LockHolders,
  error: Schema.Union([LedgerStateChanged, LockLookupFailed])
})

/**
 * Ends process `pid`, started at `startedAt`, which the latest {@link FindLockHolders} for `path`
 * reported. Succeeds without ending anything when that process has already exited. Fails with
 * {@link LedgerStateChanged} when the row is not `Leftover`, and with {@link LockHolderNotEnded}.
 */
export const EndLockHolder = Rpc.make('EndLockHolder', {
  payload: { path: Schema.String, pid: Schema.Int, startedAt: Schema.Number },
  error: Schema.Union([LedgerStateChanged, LockHolderNotEnded])
})

/**
 * Marks the `NeedsDecision` worktree at `path` as `Kept`. Fails with {@link LedgerStateChanged}
 * when the row is in any other state.
 */
export const KeepWorktree = Rpc.make('KeepWorktree', {
  payload: { path: Schema.String },
  error: LedgerStateChanged
})

/** The id of this plugin, the `plugin` argument of `callHost` and `followHost` for its RPCs. */
export const WORKTREES_PLUGIN = 'dia-worktrees'

/** Start a new worktree from the repository's default base: `origin/HEAD`, else the checked-out branch. */
export const RepositoryDefaultBase = Schema.TaggedStruct('RepositoryDefaultBase', {})
export type RepositoryDefaultBase = typeof RepositoryDefaultBase.Type

/** Start a new worktree from branch `name`; a project without that branch uses the repository default. */
export const NamedBase = Schema.TaggedStruct('NamedBase', {
  name: Schema.Trimmed.check(Schema.isNonEmpty())
})
export type NamedBase = typeof NamedBase.Type

/** The branch a new worktree starts from by default. */
export const WorktreeBaseSetting = Schema.Union([RepositoryDefaultBase, NamedBase])
export type WorktreeBaseSetting = typeof WorktreeBaseSetting.Type

/** Where a new thread works by default: in the project's checkout, or in a new worktree. */
export const NewThreadWorkspace = Schema.Literals(['Checkout', 'Worktree'])
export type NewThreadWorkspace = typeof NewThreadWorkspace.Type

/** dia's default workspace for a new thread in any project. */
export const WorkspaceDefaults = Schema.Struct({
  workspace: NewThreadWorkspace,
  base: WorktreeBaseSetting
})
export type WorkspaceDefaults = typeof WorkspaceDefaults.Type

/** One project's override of {@link WorkspaceDefaults}; a null field uses dia's default for that field. */
export const ProjectWorkspaceOverride = Schema.Struct({
  workspace: Schema.NullOr(NewThreadWorkspace),
  base: Schema.NullOr(WorktreeBaseSetting)
})
export type ProjectWorkspaceOverride = typeof ProjectWorkspaceOverride.Type

/**
 * A folder the user chose for new worktrees: an absolute local path as `isAbsolutePath` defines it,
 * so a UNC path is rejected. Surrounding spaces are rejected, not trimmed.
 */
export const ChosenWorktreesFolder = Schema.String.check(
  Schema.makeFilter((path: string) =>
    isAbsolutePath(path) ? undefined : 'expected an absolute local path'
  ),
  Schema.isTrimmed()
)

/**
 * Every saved `dia-worktrees` setting: dia's new-thread workspace default, the override of each
 * project that has one, and the folder the user chose for new worktrees (null while none is chosen).
 */
export const WorkspaceSettings = Schema.Struct({
  defaults: WorkspaceDefaults,
  projects: Schema.Record(ProjectId, ProjectWorkspaceOverride),
  worktreesFolder: Schema.NullOr(ChosenWorktreesFolder).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null))
  )
})
export type WorkspaceSettings = typeof WorkspaceSettings.Type

/** The settings while none are saved: every new thread works in the checkout. */
export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  defaults: { workspace: 'Checkout', base: RepositoryDefaultBase.make({}) },
  projects: {},
  worktreesFolder: null
}

/** The folder new worktrees are created in, and whether the user chose it. */
export const WorktreesFolder = Schema.Struct({
  path: Schema.String,
  chosen: Schema.Boolean
})
export type WorktreesFolder = typeof WorktreesFolder.Type

/** Streams the {@link WorktreesFolder} now, then after each change. */
export const FollowWorktreesFolder = Rpc.make('FollowWorktreesFolder', {
  payload: {},
  success: WorktreesFolder,
  stream: true
})

/** Saves `folder` as the folder for new worktrees; null goes back to the default folder. */
export const SetWorktreesFolder = Rpc.make('SetWorktreesFolder', {
  payload: { folder: Schema.NullOr(ChosenWorktreesFolder) }
})

/** Streams the saved {@link WorkspaceSettings}: the current settings, then the settings after each change. */
export const FollowWorkspaceSettings = Rpc.make('FollowWorkspaceSettings', {
  payload: {},
  success: WorkspaceSettings,
  stream: true
})

/** Saves dia's default workspace for new threads. */
export const SetWorkspaceDefaults = Rpc.make('SetWorkspaceDefaults', {
  payload: { defaults: WorkspaceDefaults }
})

/** Saves project `projectId`'s override; an override whose fields are both null removes it. */
export const SetProjectWorkspaceOverride = Rpc.make('SetProjectWorkspaceOverride', {
  payload: { projectId: ProjectId, override: ProjectWorkspaceOverride }
})
