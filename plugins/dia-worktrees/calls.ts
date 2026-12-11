import { isAbsolutePath, ProjectId, WorktreeInfo, WorktreeOwner } from '@dia/plugin'
import { Effect, Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** A worktree whose session runs in it now. */
export const Active = Schema.TaggedStruct('Active', {})

/** A released worktree left on disk because `changedFiles` files in it are modified or untracked. */
export const NeedsDecision = Schema.TaggedStruct('NeedsDecision', { changedFiles: Schema.Int })

/** A worktree the user chose to keep; `changedFiles` is the count recorded when it was released. */
export const Kept = Schema.TaggedStruct('Kept', { changedFiles: Schema.Int })

/** A worktree whose directory is gone; its branch is kept. */
export const Removed = Schema.TaggedStruct('Removed', {})

/** Where a worktree stands in the ledger. */
export const LedgerState = Schema.Union([Active, NeedsDecision, Kept, Removed])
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

/**
 * Force-removes the directory of the `NeedsDecision` or `Kept` worktree at `path`, deleting its
 * modified and untracked files but never its branch, and marks it `Removed`. Fails with
 * {@link LedgerStateChanged} when the row is in any other state.
 */
export const DiscardWorktree = Rpc.make('DiscardWorktree', {
  payload: { path: Schema.String },
  error: LedgerStateChanged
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
