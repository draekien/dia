import { ServiceKey } from '@dia/plugin'
import { Data, type Effect, type Option, Predicate, Schema } from 'effect'

/**
 * Identifies the git worktree a pane is running in, when the pane was
 * created against a worktree rather than the source repo directly.
 * Attach to `PaneConfig.worktree` when a pane needs isolated working-tree state.
 */
export const WorktreeInfo = Schema.Struct({
  path: Schema.String,
  branch: Schema.String,
  sourceRepo: Schema.String
})
export type WorktreeInfo = typeof WorktreeInfo.Type

/**
 * Who a worktree serves: the pane whose session runs in it and the `label` Settings › Worktrees
 * shows for it, such as `Tab: dia`.
 */
export const WorktreeOwner = Schema.Struct({
  paneId: Schema.String,
  label: Schema.String
})
export type WorktreeOwner = typeof WorktreeOwner.Type

/** A released worktree whose directory is gone; its branch is kept. */
export const WorktreeReleased = Schema.TaggedStruct('WorktreeReleased', {})
export type WorktreeReleased = typeof WorktreeReleased.Type

/**
 * A released worktree that is still on disk because `changedFiles` files in it are modified or
 * untracked; it waits for the user's decision on Settings › Worktrees.
 */
export const WorktreeKept = Schema.TaggedStruct('WorktreeKept', { changedFiles: Schema.Int })
export type WorktreeKept = typeof WorktreeKept.Type

/** What releasing a worktree did. */
export const ReleaseOutcome = Schema.Union([WorktreeReleased, WorktreeKept])
export type ReleaseOutcome = typeof ReleaseOutcome.Type

/**
 * Failure raised when `Worktrees.createWorktree` cannot create a git worktree for a pane. Carries
 * the pane id, source repo path, and the underlying cause so callers can log or surface the
 * failure.
 */
export class WorktreeCreateError extends Data.TaggedError('WorktreeCreateError')<{
  readonly paneId: string
  readonly sourceRepo: string
  readonly cause: unknown
}> {}

/**
 * Failure raised when a pane's previously-created worktree cannot be re-attached on resume:
 * `Worktrees.reattachWorktree` failed, or the worktrees plugin is not loaded. Carries the pane id,
 * worktree path, and a `cause` that is a failure object or a message string.
 */
export class WorktreeReattachError extends Data.TaggedError('WorktreeReattachError')<{
  readonly paneId: string
  readonly path: string
  readonly cause: unknown
}> {}

/**
 * Failure raised when `Worktrees.findIncludedFiles` cannot run git to match a project's
 * `.worktreeinclude`. Carries the pane id, source repo path, and the underlying cause.
 */
export class WorktreeIncludeError extends Data.TaggedError('WorktreeIncludeError')<{
  readonly paneId: string
  readonly sourceRepo: string
  readonly cause: unknown
}> {}

/**
 * A file `Worktrees.copyIncludedFiles` could not copy: its repo-relative `path` and a one-line
 * `reason` to show the user.
 */
export interface IncludedFileFailure {
  readonly path: string
  readonly reason: string
}

/**
 * The git operations behind every worktree dia creates, recorded in the `worktrees` plugin's
 * ledger and listed on Settings › Worktrees (ADR-0073).
 *
 * `createWorktree` provisions a worktree from `sourceRepo` for `owner` in a directory the plugin
 * chooses, on branch `dia/<name>`, and returns where it put them. `<name>` is `nameHint` reduced
 * to lowercase letters, digits and hyphens, or a generated `<yymmdd>-<8 hex>` name when `nameHint`
 * is `None`; a `-<hex>` suffix is added when a directory or branch with that name exists. The branch
 * starts from `base` (a branch name such as `origin/main`), or from `sourceRepo`'s `HEAD` when
 * `base` is absent; when `base` begins with a configured remote's name that remote is fetched
 * first, and a failed fetch falls back to the local copy of `base`.
 * `reattachWorktree` re-adds the worktree described by `info` on resume, checking out its existing
 * branch so committed work is preserved; it returns `info` and does nothing when the path is
 * already a registered worktree, reuses a path that exists but is an empty, unregistered
 * directory, and fails with `WorktreeReattachError` when that directory is not empty or when the
 * branch no longer exists (cause `Branch <branch> no longer exists`). `releaseWorktree` frees a
 * worktree the caller no longer runs in: a tree with no modified or untracked files is removed and
 * its branch kept (`WorktreeReleased`), and a tree with any is left on disk for the user to decide
 * (`WorktreeKept`); it never fails, because teardown must not block on it. After either outcome
 * the caller has nothing left to do: files a process kept from being deleted stay on disk and the
 * provider tracks them.
 *
 * `findIncludedFiles` returns `None` when `sourceRepo` has no `.worktreeinclude`, otherwise the
 * repo-relative paths (forward slashes) of the untracked files that match it and are gitignored;
 * it fails with `WorktreeIncludeError` when git cannot run. `copyIncludedFiles` copies those
 * paths from `worktree.sourceRepo` into `worktree.path`, never overwriting a file that already
 * exists there; it never fails and returns one {@link IncludedFileFailure} per file it could not
 * copy.
 */
export interface Worktrees {
  readonly createWorktree: (
    sourceRepo: string,
    owner: WorktreeOwner,
    nameHint: Option.Option<string>,
    base?: string
  ) => Effect.Effect<WorktreeInfo, WorktreeCreateError>
  readonly releaseWorktree: (info: WorktreeInfo, paneId: string) => Effect.Effect<ReleaseOutcome>
  readonly reattachWorktree: (
    info: WorktreeInfo,
    paneId: string
  ) => Effect.Effect<WorktreeInfo, WorktreeReattachError>
  readonly findIncludedFiles: (
    sourceRepo: string,
    paneId: string
  ) => Effect.Effect<Option.Option<ReadonlyArray<string>>, WorktreeIncludeError>
  readonly copyIncludedFiles: (
    worktree: WorktreeInfo,
    files: ReadonlyArray<string>,
    paneId: string
  ) => Effect.Effect<ReadonlyArray<IncludedFileFailure>>
}

const worktreeOperations = [
  'createWorktree',
  'releaseWorktree',
  'reattachWorktree',
  'findIncludedFiles',
  'copyIncludedFiles'
] as const

const hasWorktreeOperations = (value: unknown): value is Worktrees =>
  worktreeOperations.every(
    (operation) => Predicate.hasProperty(value, operation) && Predicate.isFunction(value[operation])
  )

/**
 * The key the `worktrees` plugin provides its {@link Worktrees} under. It reads as `Worktrees` and accepts
 * a value with every `Worktrees` operation as a function; any other value reads as not provided. Read
 * it with `ctx.whenProvided`, and keep no `Worktrees` once it is withdrawn (ADR-0055).
 */
export const WorktreesKey = ServiceKey.make('worktrees', hasWorktreeOperations)
