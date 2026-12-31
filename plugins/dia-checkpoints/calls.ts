import { GitFileChange } from '@dia-plugin/dia-git/git'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/**
 * A turn with no end recorded: it is running, or it was interrupted and no later turn has started.
 * `turn` counts from 1, from the run's last conversation reset; `prompt` is the first line of the turn's first message.
 */
export const TurnOpen = Schema.TaggedStruct('TurnOpen', {
  turn: Schema.Int,
  prompt: Schema.String
})
/** An open turn; see {@link TurnOpen}. */
export type TurnOpen = typeof TurnOpen.Type

/** A finished turn and the files that differ between its start and its end. */
export const TurnFinished = Schema.TaggedStruct('TurnFinished', {
  turn: Schema.Int,
  prompt: Schema.String,
  files: Schema.Array(GitFileChange)
})
/** A finished turn; see {@link TurnFinished}. */
export type TurnFinished = typeof TurnFinished.Type

/** One turn of a run, open or finished. */
export const TurnChanges = Schema.Union([TurnOpen, TurnFinished])
/** One turn of a run; see {@link TurnChanges}. */
export type TurnChanges = typeof TurnChanges.Type

/** A run's turns in order; empty while git, runs or run events are not provided, or the run has no records. */
export const RunTurns = Schema.TaggedStruct('RunTurns', { turns: Schema.Array(TurnChanges) })
/** A run's recorded turns; see {@link RunTurns}. */
export type RunTurns = typeof RunTurns.Type

/** The run's working directory is not in a git repository, so it has no turn snapshots. */
export const NotARepository = Schema.TaggedStruct('NotARepository', {})
/** A run outside a git repository; see {@link NotARepository}. */
export type NotARepository = typeof NotARepository.Type

/** What {@link FollowRunChanges} reports about a run: its turns, or that it is not in a git repository. */
export const RunChanges = Schema.Union([RunTurns, NotARepository])
/** What is known about a run's changes; see {@link RunChanges}. */
export type RunChanges = typeof RunChanges.Type

/** The working tree against `HEAD`, untracked files included. */
export const Uncommitted = Schema.TaggedStruct('Uncommitted', {})
/** The working tree against `HEAD`; see {@link Uncommitted}. */
export type Uncommitted = typeof Uncommitted.Type

/**
 * The working tree against the run's turn 1 start snapshot: the first turn since the run's last
 * conversation reset.
 */
export const SinceSessionStart = Schema.TaggedStruct('SinceSessionStart', {})
/** The working tree against the run's start; see {@link SinceSessionStart}. */
export type SinceSessionStart = typeof SinceSessionStart.Type

/** The working tree against the merge-base of `HEAD` and the repository's base branch. */
export const BranchVsBase = Schema.TaggedStruct('BranchVsBase', {})
/** The working tree against the branch's fork point; see {@link BranchVsBase}. */
export type BranchVsBase = typeof BranchVsBase.Type

/** A view that compares a base commit with the run's working tree now. */
export const WorkingTreeView = Schema.Union([Uncommitted, SinceSessionStart, BranchVsBase])
/** A working-tree view; see {@link WorkingTreeView}. */
export type WorkingTreeView = typeof WorkingTreeView.Type

/**
 * A reading a {@link ViewFiles} reported. Pass `ViewFiles.reading` unchanged; it names the view's
 * base and the working tree snapshot the file list was taken between. Any other string fails
 * decoding. The pattern guards the git boundary; consumers must not parse the reading.
 */
export const Reading = Schema.String.check(
  Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})\.\.(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
)
/** A working-tree view's reading; see {@link Reading}. */
export type Reading = typeof Reading.Type

/** Finished turn `turn` of a run: its start snapshot against its end snapshot. */
export const TurnComparison = Schema.TaggedStruct('TurnComparison', { turn: Schema.Int })
/** One finished turn; see {@link TurnComparison}. */
export type TurnComparison = typeof TurnComparison.Type

/** One reading of a working-tree view: the base and the snapshot its file list was taken between. */
export const ViewComparison = Schema.TaggedStruct('ViewComparison', { reading: Reading })
/** One reading of a working-tree view; see {@link ViewComparison}. */
export type ViewComparison = typeof ViewComparison.Type

/** What a file patch is taken between: one turn, or one reading of a working-tree view. */
export const Comparison = Schema.Union([TurnComparison, ViewComparison])
/** What a file patch is taken between; see {@link Comparison}. */
export type Comparison = typeof Comparison.Type

/**
 * The files one reading of a working-tree view found changed. `reading` is an opaque identifier:
 * pass it back unchanged in a {@link ViewComparison}, and do not interpret it. Two reads in
 * different seconds have different readings even when no file changed. `baseBranch` names the
 * branch a {@link BranchVsBase} reading compared against, such as `origin/main`; the other views
 * leave it out.
 */
export const ViewFiles = Schema.TaggedStruct('ViewFiles', {
  files: Schema.Array(GitFileChange),
  reading: Reading,
  baseBranch: Schema.optionalKey(Schema.String)
})
/** A working-tree view's changed files; see {@link ViewFiles}. */
export type ViewFiles = typeof ViewFiles.Type

/** {@link SinceSessionStart} for a run with no turns. */
export const NoTurns = Schema.TaggedStruct('NoTurns', {})
/** A run with no turns; see {@link NoTurns}. */
export type NoTurns = typeof NoTurns.Type

/**
 * {@link BranchVsBase} in a repository with no resolvable `origin/HEAD`, `main` or `master`, none
 * that shares history with `HEAD`, or no commit on `HEAD` yet.
 */
export const NoBaseBranch = Schema.TaggedStruct('NoBaseBranch', {})
/** A repository with no base branch; see {@link NoBaseBranch}. */
export type NoBaseBranch = typeof NoBaseBranch.Type

/** {@link Uncommitted} in a repository with no commit yet. */
export const NoCommits = Schema.TaggedStruct('NoCommits', {})
/** A repository with no commit; see {@link NoCommits}. */
export type NoCommits = typeof NoCommits.Type

/**
 * The view could not be read: a required service is not provided, the run is unknown, or git
 * failed for a reason other than a missing repository.
 */
export const ViewUnavailable = Schema.TaggedStruct('ViewUnavailable', {})
/** A view that could not be read; see {@link ViewUnavailable}. */
export type ViewUnavailable = typeof ViewUnavailable.Type

/**
 * What {@link FollowWorkingTreeView} reports. `NoTurns` comes only from {@link SinceSessionStart},
 * `NoBaseBranch` only from {@link BranchVsBase}, and `NoCommits` only from {@link Uncommitted}.
 */
export const WorkingTreeChanges = Schema.Union([
  ViewFiles,
  NoTurns,
  NoBaseBranch,
  NoCommits,
  NotARepository,
  ViewUnavailable
])
/** What is known about a working-tree view; see {@link WorkingTreeChanges}. */
export type WorkingTreeChanges = typeof WorkingTreeChanges.Type

/**
 * The changes of run `runId` could not be read: git, runs or run events are not provided, the run
 * or its turn has no records, or git failed.
 */
export class ChangesUnavailable extends Schema.TaggedError<ChangesUnavailable>()(
  'ChangesUnavailable',
  { runId: Schema.String }
) {}

/**
 * Run `runId`'s changes, now, after each turn snapshot of the run and after a conversation reset:
 * {@link RunTurns}, or {@link NotARepository} when the run's working directory is not in a git
 * repository.
 */
export const FollowRunChanges = Rpc.make('FollowRunChanges', {
  payload: { runId: Schema.String },
  success: RunChanges,
  stream: true
})

/**
 * View `view` of run `runId`, read on subscribe and again after each turn snapshot of the run and
 * after a conversation reset.
 */
export const FollowWorkingTreeView = Rpc.make('FollowWorkingTreeView', {
  payload: { runId: Schema.String, view: WorkingTreeView },
  success: WorkingTreeChanges,
  stream: true
})

/**
 * The patch of `path` in `comparison` of run `runId`, as `git diff` prints it. For a renamed file,
 * `previousPath` names the path it had before; leave the key out for any other file.
 */
export const GetFileDiff = Rpc.make('GetFileDiff', {
  payload: {
    runId: Schema.String,
    comparison: Comparison,
    path: Schema.String,
    previousPath: Schema.optionalKey(Schema.String)
  },
  success: Schema.String,
  error: ChangesUnavailable
})
