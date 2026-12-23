# `dia-checkpoints` plugin

Issue: draekien/dia#249, step 11 of `docs/plans/2026-11-13-foundation.md`. Decisions: ADR-0076 ("Diffs and checkpoints" row). Builds on `dia-git` (`docs/designs/dia-git.md`, D8).

`dia-checkpoints` records the working tree of each run as a git snapshot when a turn starts and when it ends, and shows, in a `Changes` panel of the chat right panel (`docs/designs/right-panel.md`), each turn of the run with the files it changed and each file's diff. The panel first shipped as a session rail card (PR #264) and moved to the right panel for issue #139. The name `dia-checkpoints` is the issue's provisional name and is kept. Elsewhere in dia "checkpoint" names the Agent SDK's rewind point (`RewindToCheckpoint`, ADR-0045); this plugin calls its records *turn snapshots*.

## Success criteria

1. Each run lists the files it changed per turn. (Test: `checkpoints.test.ts` over a real repo: `beginTurn`, a modified tracked file and a new untracked file, `endTurn`; `turns` returns one finished turn whose files are those two with their line counts, and the repo's index, `HEAD` and `git status` are unchanged. App: send a turn that makes the agent edit a file through Bash; the `Changes` panel lists the file under that turn, and the turn header reads `1 file +N −N`.)
2. Each file's diff is shown per turn. (Test: `fileDiff(turn, path)` returns the patch of that file between the turn's two snapshots, and only that file. App: open the file row in the panel and see its patch.)
3. A turn that never received an end ends at the next turn's start, and a later end replaces an earlier one. (Test: `beginTurn` twice gives a first turn ending at the second's start snapshot; `endTurn` twice keeps the second snapshot.)
4. Turn boundaries come from the run's events. (Test: `boundaryOf` maps `PaneUserMessagesSent` to a start with the first message's first line, `PaneAttentionChanged` to `Completed`, `Errored`, `Crashed` and each parked state to an end, and `Idle`, `AwaitingPermission` and every other event to nothing.)
5. A run whose directory is not in a git repository shows `Not a git repository`. (Test: `host.test.ts` follows a run in a plain temporary directory and receives `NotARepository`. App: a session in a folder outside any repository shows the line in the panel.)

## Decisions taken without the user

D1. **How turn snapshots relate to the Agent SDK's file rewind (ADR-0045): they are separate, and snapshots are read-only.** Rewind keeps using `rewindFiles` with the user turn's uuid and `resumeSessionAt` (ADR-0045, `docs/reasoning/2026-07-19-file-checkpoint-rewind-uuid-composition.md`); `dia-checkpoints` neither restores files nor takes part in a rewind. Reasons: the SDK's checkpoints expose no diff or file list, and track only edits made through Write, Edit and NotebookEdit in the main conversation, not Bash commands or subagent edits (SDK docs, "File checkpointing › Limitations", read 2026-11-13); a git snapshot of the working tree records every change whoever made it, which "files it changed" needs. After a rewind the next turn's start snapshot holds the rewound tree, so later turns' diffs stay correct. The turns the rewind discarded stay listed under their own prompts, because their changes happened and a rewind does not undo Bash changes. Alternative: restore files from the snapshot on rewind (t3code `restoreCheckpoint`) (rejected: it would also revert the user's own edits and other runs' edits in a shared directory, and replace an accepted ADR's mechanism without a reported problem). Alternative: drop the discarded turns on `PaneRewoundToCheckpoint` (rejected: the event names a message uuid, and nothing maps that uuid to a turn number without a second store).

D2. **Snapshots are commits stored under refs in the run's repository, `refs/dia/checkpoints/<runId>/<turn>/start` and `…/end`, and the refs are the only store.** A snapshot stages the working tree (tracked files and untracked files `.gitignore` does not exclude) into a temporary index that starts as a copy of the repository's index, so unchanged files are not rehashed, writes a tree and a parentless commit as a fixed author (`dia`, `dia@localhost`) without signing, and points the given refs at it. The real index, `HEAD`, branches and the working tree are not touched. Refs outside `refs/worktree/`, `refs/bisect/` and `refs/rewritten/` are shared by all worktrees of a repository (git-worktree docs), so the records survive a released worktree. The start commit's message is the turn's prompt (first line of the first message, at most 120 characters), which the panel shows. Turn numbers start at 1 and are one more than the run's highest. Alternative: a database table of turns (rejected: it would duplicate what the refs hold and could disagree with them). Alternative: t3code's commit with `HEAD` as parent (rejected: dia has no use for authored-path detection yet).

D3. **A turn starts at `PaneUserMessagesSent` and ends at a `PaneAttentionChanged` to `Completed`, `Errored`, `Crashed` or a parked state; an end always replaces the latest turn's end.** `Idle` is not an end, because `dia-runs` sets `Idle` mid-turn after a request is answered or a message steers (`live-run.ts`, `answered`, `sendMessage`). Replacing covers two cases: a parked turn that resumes and later completes ends at completion; and if a steered turn's own end arrives after the next turn's `PaneUserMessagesSent` (unverified ordering), the next turn's real end replaces it. A turn still open when the next one starts gets the new start snapshot as its end, which covers interrupts (`interrupt` sets only `Idle`), and a dia restart mid-turn. `PaneUserMessagesSent` is emitted only by a live run (`live-run.ts`), never by transcript catch-up, and every `PaneSignal` is stored in the run's log (`contract.ts`, `PaneSignal`). The snapshot is taken when the event is read, so a change made between the event and the snapshot can fall in the neighbouring turn. Alternative: `Runs.busy` (rejected: a run waiting on a request is not busy, which would split a turn).

D4. **File lists and diffs are computed between a turn's two snapshot commits on request, with rename detection on.** A file removed from one path and added at another with at least git's default 50% similarity is one `renamed` change with its `previousPath`. `fileDiff` passes `Git.diff` both commits, `renames: true` and a literal pathspec for each of the file's paths. A literal pathspec also matches a directory's contents, so when one path of a rename is a directory prefix of the other (`k` moved to `k/inner`), the patch also contains the other files under it. Above `diff.renameLimit`, git can report an edited rename as a deletion and an addition. Binary files are listed with no line counts. Each finished turn's file list is cached in memory by its two commit ids, so following a run runs `git diff --numstat` once per finished turn.

D5. **A turn without an end is shown as open, with no files** ("Changes show when this turn ends"). An interrupted turn stays open until the next turn starts. Diffing an open turn would need a snapshot per view. Alternative: diff the start snapshot against the live working tree (rejected: `git diff <commit>` omits untracked files). A working-tree view (D10–D16) diffs a fresh snapshot instead, because the user asks for the working tree now; an open turn stays without files.

D6. **A deleted run's records are deleted; an archived run's stay.** When `Runs.retire(runId, 'deleted')` removes a run's row, `dia-checkpoints` deletes every record of that run (turn snapshots and the working-tree snapshot) from the repository the run was opened in (`sourceDirectory`, D18), and each time the plugin's services are provided (app load or plugin reload) it deletes, in each repository some row names, the records of every run id that has no row (D17–D21, #344); a second dia profile that uses the same repository loses its records to this sweep (D19). `git gc` then prunes the snapshots' objects once they have been unreachable for `gc.pruneExpire` (two weeks by default; unverified here) and a `git gc` runs. An archived run keeps its row, so its records stay.

D7. **A run whose directory is not in a git repository has no records**; its snapshot fails with `GitError`, logged at debug level. `FollowRunChanges` reports `NotARepository` when reading the run's refs fails with a `GitError` whose stderr contains `not a git repository` (git's message, which t3code matches the same way in `GitVcsDriverCore.ts`), and the panel shows `Not a git repository`; any other `GitError` reports no turns and the panel shows `No changes yet`. A git installation whose messages are translated reports no turns instead. Runs that share one directory (no worktree) each see the other's changes in their diffs.

D8. **Snapshots run one at a time, in event order, for every run**, in one fiber following `RunEvents.subscribe`. A slow snapshot delays the next run's.

D9. **`GitFileChange` is a schema in `git-seam.ts`, exported from `@dia/plugin`**, used by the seam and by the plugin's call schema, so the shape is declared once (the `RunAnswer` precedent in `runs-seam.ts`).

## Interface

### Kernel seam additions (`src/host/services/git-seam.ts`)

```ts
/** A ref and the subject line of the commit it points at. */
export interface GitRef { readonly name: string; readonly subject: string }

interface Git {
  // …existing members
  /** Records `cwd`'s working tree (tracked files and untracked files `.gitignore` does not exclude) as a parentless commit with `message`, and points every ref in `refs` at it. Leaves the index, `HEAD` and the working tree unchanged; needs no git identity. */
  readonly snapshot: (cwd: string, refs: NonEmptyReadonlyArray<string>, message: string) => Effect.Effect<void, GitError>
  /** The refs whose name starts with `prefix`, in name order. */
  readonly refs: (cwd: string, prefix: string) => Effect.Effect<ReadonlyArray<GitRef>, GitError>
  /** The files that differ between commits `from` and `to`; `renames` reports a rename as one change. */
  readonly changedFiles: (cwd: string, from: string, to: string, options?: { readonly renames?: boolean }) => Effect.Effect<ReadonlyArray<GitFileChange>, GitError>
}
```

`GitFileChange` (in `git-seam.ts`) is a union: `{ path, status: 'added' | 'modified' | 'deleted', added, deleted, binary }`, or the same fields with `status: 'renamed'` and `previousPath`. Line counts are 0 when `binary`. `changedFiles` runs one `git diff --raw --numstat -z`, with `--find-renames` when `renames` is set and `--no-renames` otherwise (`dia-creator` needs one change per path).

`GIT_MEMBERS` gains the three names. `makeGit`'s `run` takes an optional environment merged over `GIT_TERMINAL_PROMPT=0`; `snapshot` passes `GIT_INDEX_FILE` inside a `FileSystem.makeTempDirectoryScoped` directory and `-c core.splitIndex=false`. `makeGit` then requires `FileSystem` and `Path` besides `ChildProcessSpawner`; every caller provides `NodeServices.layer` or both services. `docs/designs/dia-git.md` is updated to match.

### Plugin (`plugins/dia-checkpoints`)

`plugin.json`: `category: feature`, `host: host.ts`, `renderer: renderer.ts`, `load: eager`; it exports no module (its own renderer imports `calls.ts`, as `dia-inbox` does).

`calls.ts` (each export documented):

```ts
/** A turn still running, or interrupted with no later turn: its number and prompt. */
export const TurnOpen = Schema.TaggedStruct('TurnOpen', { turn: Schema.Int, prompt: Schema.String })
/** A finished turn with the files it changed. */
export const TurnFinished = Schema.TaggedStruct('TurnFinished', { turn: Schema.Int, prompt: Schema.String, files: Schema.Array(GitFileChange) })
/** One turn of a run, open or finished. */
export const TurnChanges = Schema.Union([TurnOpen, TurnFinished])
/** Run `runId`'s turns could not be read: git, runs or run events are not provided, the run is unknown, or git failed. */
export class ChangesUnavailable extends Schema.TaggedErrorClass<ChangesUnavailable>()('ChangesUnavailable', { runId: Schema.String }) {}
/** A run's turns in order; empty while the services are not provided or the run has no records. */
export const RunTurns = Schema.TaggedStruct('RunTurns', { turns: Schema.Array(TurnChanges) })
/** The run's directory is not in a git repository (D7). */
export const NotARepository = Schema.TaggedStruct('NotARepository', {})
export const RunChanges = Schema.Union([RunTurns, NotARepository])
/** Run `runId`'s changes, now and after each snapshot of the run. */
export const FollowRunChanges = Rpc.make('FollowRunChanges', { payload: { runId }, success: RunChanges, stream: true })
/** The patch of `path` in finished turn `turn` of run `runId`. */
export const GetFileDiff = Rpc.make('GetFileDiff', { payload: { runId, turn, path }, success: Schema.String, error: ChangesUnavailable })
```

### Internal modules

- `checkpoints.ts` — `makeCheckpoints(git)` returns the turn record of any run, given its id and directory; owns the ref layout and the file-list cache. `beginTurn(runId, cwd, prompt)`, `endTurn(runId, cwd)` (does nothing when the run has no turn), `turns(runId, cwd)` and `fileDiff(runId, cwd, turn, path)`.
- `boundaries.ts` — `boundaryOf(event: StoredEvent): Option<Boundary>`, `Boundary = TurnStart { prompt } | TurnEnd`: whether a stored run event starts or ends a turn.
- `host.ts` — inside `ctx.whenProvided([RunsKey, RunEventsKey, GitKey])`: subscribes, maps each committed event to a boundary, looks up the run's `cwd` with `Runs.list`, calls `beginTurn`/`endTurn`, then publishes the run id to a `PubSub`; the calls read the current services from a `SubscriptionRef` (the `dia-inbox` precedent), so outside that scope `FollowRunChanges` emits `RunTurns` with no turns and `GetFileDiff` fails `ChangesUnavailable`.
- `changes-panel.tsx`, `renderer.ts` — a `PanelsSlot` entry `Changes` (order 40) for every chat tab; its Each turn view lists turns newest first, spaced apart with no dividers; each turn header shows `Turn N`, the prompt and, for a finished turn with files, `2 files +14 −3` (`1 file` in the singular; binary files count as files with no lines). File rows show the file name, its folder muted, `new`, `deleted`, `renamed` or `moved`, and the line counts with a zero side left out (`binary` for a binary file); a row expands to its patch, fetched with `GetFileDiff`, with added and deleted lines coloured and no height cap, because the panel body scrolls. Empty states: `No changes yet`, `Not a git repository`.

## Working-tree views (#140)

Adds three working-tree views to the Changes panel: `Since session start` (the default), `Uncommitted` and `Branch vs base`, chosen from one Compare menu beside `Each turn`. Each view compares a base commit with a fresh snapshot of the run's working tree and lists the changed files, each opening to its patch.

Issue: draekien/dia#140, part of #72. Scope: module (`plugins/dia-checkpoints`), plus one new member and one changed return type on the kernel `Git` seam.

### Success criteria

1. Uncommitted lists a modified tracked file and a new untracked file with their line counts, and the repo's index, `HEAD` and `git status --porcelain` output are unchanged. (Test: `checkpoints.test.ts` over a real repo. App: edit a tracked file and add an untracked one in the fixture; the view lists both.)
2. Since session start lists every file that differs between turn 1's start snapshot and the working tree; a run with no turns reports `NoTurns`, shown as `No changes yet`. (Test: `checkpoints.test.ts`.)
3. Branch vs base lists the files that differ between `git merge-base HEAD <base>` and the working tree, where `<base>` is `origin/HEAD`'s branch when it resolves to a commit, else local `main`, else local `master`; with none of them, no merge-base, or no commit on `HEAD`, it reports `NoBaseBranch`, shown as `No base branch`. (Test: `checkpoints.test.ts` with a branch off `main` and one uncommitted change; a repo with only branch `trunk`; an orphan branch with no commit next to `main`.)
4. Opening a file row in any view shows that file's patch between that view's base and the snapshot the list came from. (Test: `fileDiff` with each comparison returns the patch of that file only, and a second snapshot taken after a further edit does not change the patch of the first. App: open a row in `Uncommitted`.)
5. A run outside a git repository reports `NotARepository` in every view, shown as `Not a git repository`. (Test: `host.test.ts` follows each view for a run in a plain temporary directory.)
6. `Uncommitted` in a repository with no commit reports `NoCommits`, shown as `No commits yet`. (Test: `checkpoints.test.ts` over `git init` with one untracked file.)

### Interface

#### Kernel seam changes (`src/host/services/git-seam.ts`)

```ts
interface Git {
  // …existing members
  /** Records `cwd`'s working tree as a parentless commit, points every ref in `refs` at it, and returns the commit's id. */
  readonly snapshot: (cwd: string, refs: Arr.NonEmptyReadonlyArray<string>, message: string) =>
    Effect.Effect<string, GitError>
  /** The best common ancestor commit of `a` and `b` in `cwd`, or `None` when they share no history. */
  readonly mergeBase: (cwd: string, a: string, b: string) => Effect.Effect<Option.Option<string>, GitError>
}
```

- `plugins/dia-git/git.ts`: `snapshot` returns the `commit-tree` output it already reads; `mergeBase` is `runOptional(cwd, ['merge-base', a, b], 1)`, because git exits 1 when there is no common ancestor (git-merge-base docs; unverified by a run until `git.test.ts` covers it).
- `GIT_MEMBERS` gains `'mergeBase'`. No test fake implements the full `Git` (`plugins/dia-checkpoints/host.test.ts` uses the real `makeGit`; `dia-creator` fakes a `Pick<Git, …>`), so no fake changes.
- `PLUGIN_API_VERSION` and every `plugin.json` `api` field go from `0.0.51` to `0.0.52`, as commit 7a085a20 (PR #342) did for its seam change.
- `DiaRpcs` is unchanged (plugin calls are served through `ctx.serve`), so `PROTOCOL_VERSION` stays.
- `docs/designs/dia-git.md` records `mergeBase` and the `snapshot` return value.

#### Calls (`plugins/dia-checkpoints/calls.ts`)

Every export below has a JSDoc, and every schema const has a paired `export type X = typeof X.Type` with "; see {@link X}." as the file's existing exports do.

```ts
/** The working tree against `HEAD`, untracked files included. */
export const Uncommitted = Schema.TaggedStruct('Uncommitted', {})
/** The working tree against the run's turn 1 start snapshot. */
export const SinceSessionStart = Schema.TaggedStruct('SinceSessionStart', {})
/** The working tree against the merge-base of `HEAD` and the repository's base branch. */
export const BranchVsBase = Schema.TaggedStruct('BranchVsBase', {})
/** A view that compares a base commit with the run's working tree now. */
export const WorkingTreeView = Schema.Union([Uncommitted, SinceSessionStart, BranchVsBase])

/** Finished turn `turn` of a run: its start snapshot against its end snapshot. */
export const TurnComparison = Schema.TaggedStruct('TurnComparison', { turn: Schema.Int })
/**
 * A reading a `ViewFiles` reported. Pass `ViewFiles.reading` unchanged; it names the view's base
 * and the working tree snapshot the file list was taken between. Any other string fails decoding.
 * The pattern guards the git boundary; consumers must not parse the reading.
 */
export const Reading = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})\.\.(?:[0-9a-f]{40}|[0-9a-f]{64})$/))
/** One reading of a working-tree view: the base and the snapshot its file list was taken between. */
export const ViewComparison = Schema.TaggedStruct('ViewComparison', { reading: Reading })
/** What a file patch is taken between: one turn, or one reading of a working-tree view. */
export const Comparison = Schema.Union([TurnComparison, ViewComparison])

/**
 * The files one reading of a working-tree view found changed. `reading` is an opaque identifier:
 * pass it back unchanged in a `ViewComparison`, and do not interpret it. Two reads in different
 * seconds have different readings even when no file changed. `baseBranch` names the branch a
 * `BranchVsBase` reading compared against, such as `origin/main`; the other views leave it out.
 */
export const ViewFiles = Schema.TaggedStruct('ViewFiles', { files: Schema.Array(GitFileChange), reading: Reading, baseBranch: Schema.optionalKey(Schema.String) })
/** `SinceSessionStart` for a run with no turns. */
export const NoTurns = Schema.TaggedStruct('NoTurns', {})
/** `BranchVsBase` in a repository with no resolvable `origin/HEAD`, `main` or `master`, or none that shares history with `HEAD`. */
export const NoBaseBranch = Schema.TaggedStruct('NoBaseBranch', {})
/** `Uncommitted` in a repository with no commit yet. */
export const NoCommits = Schema.TaggedStruct('NoCommits', {})
/** The view could not be read: a required service is not provided, the run is unknown, or git failed for a reason other than a missing repository. */
export const ViewUnavailable = Schema.TaggedStruct('ViewUnavailable', {})
/**
 * What {@link FollowWorkingTreeView} reports. `NoTurns` comes only from `SinceSessionStart`,
 * `NoBaseBranch` only from `BranchVsBase`, and `NoCommits` only from `Uncommitted`.
 */
export const WorkingTreeChanges = Schema.Union([ViewFiles, NoTurns, NoBaseBranch, NoCommits, NotARepository, ViewUnavailable])

/** View `view` of run `runId`, read on subscribe and again after each turn snapshot of the run. */
export const FollowWorkingTreeView = Rpc.make('FollowWorkingTreeView', {
  payload: { runId: Schema.String, view: WorkingTreeView },
  success: WorkingTreeChanges,
  stream: true
})

/** The patch of `path` in `comparison` of run `runId`; `previousPath` only for a renamed file. */
export const GetFileDiff = Rpc.make('GetFileDiff', {
  payload: { runId: Schema.String, comparison: Comparison, path: Schema.String, previousPath: Schema.optionalKey(Schema.String) },
  success: Schema.String,
  error: ChangesUnavailable
})
```

`FollowRunChanges`, `TurnOpen`, `TurnFinished`, `RunTurns`, `NotARepository` and `ChangesUnavailable` are unchanged.

#### Checkpoints (`plugins/dia-checkpoints/checkpoints.ts`)

```ts
interface Checkpoints {
  // beginTurn, endTurn, turns unchanged
  /**
   * Reads `view` of run `runId` now: resolves the view's base, records `cwd`'s working tree as the
   * run's latest snapshot, and returns the files that differ between them with the reading that
   * names both. Reports `NoTurns`, `NoBaseBranch` or `NoCommits`, without recording a snapshot,
   * when the base does not exist. Leaves the index, `HEAD` and the working tree unchanged.
   */
  readonly viewFiles: (runId: string, cwd: string, view: WorkingTreeView) =>
    Effect.Effect<ViewFiles | NoTurns | NoBaseBranch | NoCommits, GitError>
  /**
   * The patch of `path` in `comparison`: a finished turn's start against its end, or a reading's
   * base against its snapshot. Fails with `ChangesUnavailable` when the turn is not recorded or
   * has no end.
   */
  readonly fileDiff: (runId: string, cwd: string, comparison: Comparison, path: string) =>
    Effect.Effect<string, GitError | ChangesUnavailable>
}
```

Base of each view:

| View | Base | Missing base |
| --- | --- | --- |
| `Uncommitted` | `resolveCommit(cwd, 'HEAD')` | `NoCommits` |
| `SinceSessionStart` | turn 1's `start` ref | `NoTurns` |
| `BranchVsBase` | `mergeBase(cwd, 'HEAD', b)`, where `b` = `remoteHead(cwd, 'origin')` when `resolveCommit(cwd, b)` is `Some`, else `main` when `branchExists`, else `master` when `branchExists` | `NoBaseBranch` |

- The snapshot is `git.snapshot(cwd, ['refs/dia/checkpoints/<runId>/working-tree'], 'Working tree')`, and the reading is `<base>..<snapshot>` from the ids `viewFiles` resolved and `snapshot` returned. The ref keeps the latest snapshot reachable; an earlier snapshot is unreachable once the ref moves and stays readable until `git gc` prunes unreachable objects (`gc.pruneExpire`, two weeks by default; unverified), after which `fileDiff` fails with `GitError`, reported as `ChangesUnavailable`. `recordsOf` skips the ref, because its first segment is not an integer and its edge is not `start` or `end` (`checkpoints.ts:20-26`).
- File lists use `Git.changedFiles(cwd, base, snapshot, { renames: true })` with the two ids `viewFiles` resolved, and are not cached. Patches split the reading at `..` and use `Git.diff` with `revisions: [base, snapshot]`, `renames: true` and a `:(top,literal)` path for each of the file's paths, as turn patches do.
- `viewFiles` logs `Effect.logDebug('Read a working-tree view', { runId, view: view._tag, files: files.length })` after a read, and `Effect.logDebug('No base for a working-tree view', { runId, view: view._tag, result: base._tag })` when the base is missing.

#### Host (`plugins/dia-checkpoints/host.ts`)

- `ctx.serve(FollowWorkingTreeView, …)`: the `FollowRunChanges` pattern. On subscribe and after each publish of `runId` to `recorded`, it calls `viewFiles(runId, cwd, view)`. A `GitError` whose stderr contains `not a git repository` reports `NotARepository`; any other `GitError` or an unknown run reports `ViewUnavailable`, logged with `Effect.logWarning`. While git, runs or run events are not provided it reports `ViewUnavailable` without a log, as `FollowRunChanges` reports no turns: that is the state before the plugins load. The read runs uninterruptibly, so a Refresh or a view switch that ends the subscription does not stop git while it holds the `working-tree` ref's lock file.
- `GetFileDiff` passes `comparison` through to `checkpoints.fileDiff`. A `reading` that does not match `Reading` fails payload decoding before the handler runs, so no renderer string reaches git's revision arguments unchecked; the renderer receives `PluginCallInvalid` (`src/host/plugins/plugin-messages.ts:176`).

#### Panel (`plugins/dia-checkpoints/changes-panel.tsx`)

Before editing it, invoke the `shadcn` and `impeccable` skills, as `src/renderer/CLAUDE.md` requires.

```
Changes
[ Since session start ▾ ]                   [↻]   (borderless Select labelled "Compare"; Refresh only for working-tree views)
3 files changed since the session started +5 −1
  a.txt                             +2
  format.ts   src/lib/helpers   new +3
  util.ts     src/lib       deleted −1
```

- The menu offers `Since session start`, `Uncommitted`, `Branch vs base` and `Each turn`, in that order. The choice is kept per run in `chosenViews`, an `Atom.family` keyed on the run id and kept alive, so it survives closing and reopening the panel; a new run starts on `Since session start`.
- A working-tree view follows `Atom.make(followHost(PLUGIN, FollowWorkingTreeView, { runId, view }))`, made in `useMemo` keyed on `runId` and the view tag (the `diffAtom` pattern, which passes the module's `PLUGIN` name). `Refresh` (`RefreshCwIcon`, tooltip `Read the working tree again`) calls `useAtomRefresh` on that atom (the retry pattern in `plugins/dia-inbox/inbox-page.tsx`), which re-subscribes and takes a new reading; its icon spins while the atom is waiting.
- Each row requests its patch with `ViewComparison.make({ reading })` from the list's current reading. The set of open paths is state in `FileList` and survives a new reading, so an open patch re-reads instead of closing.
- `FileRow` and `Patch` take a `comparison: Comparison`; the Each turn view passes `TurnComparison.make({ turn })`.
- File rows show the name in medium-weight mono, the folder muted, `new` for an added file, `deleted` for a deleted one, `renamed` or `moved` (same name, another folder), then `+n` in `--syntax-addition` and `−n` in `--syntax-deletion` (a zero side is left out; `binary` for a binary file). A renamed file's row reads `old.ts → new.ts`, each name truncating on its own, and its open row shows both full paths above the patch. A patch renders as `.dia-code` rows with new-side line numbers in the gutter and `data-mark` on added and removed lines.
- Summary line: `fileCount(files)`, then `changed since the session started`, `changed since the last commit` or `changed since branching from <baseBranch>`, then the line totals from `lineTotals(files)`.
- States, each an `Empty` with a title and a sentence: `No changes since the session started`, `No uncommitted changes` and `No changes against <baseBranch>` for a `ViewFiles` with no files; `No changes yet` (`NoTurns`, or a run with no turns under Each turn); `No commits yet` with a `Show since session start` button; `No base branch` (`dia looked for origin/HEAD, main and master, and found none that shares history with this branch.`); `Not a git repository`; `Could not read the changes` with a `Try again` button that refreshes the atom (`ViewUnavailable`, or a failed Each turn read). `Reading the working tree…` and `Reading turns…` show after 150 ms while the first result is pending.

### Decisions

D10. **One `Comparison` type for every patch request** — the Turns view and the working-tree views open file rows the same way, so `FileRow` and `Patch` take one value that names what to diff, and `GetFileDiff` keeps one call. The renderer holds a reading as an opaque token and never interprets it (Information Hiding).

D11. **Each patch names the reading its list came from** — two reads of one run can overlap (Refresh while the previous subscription is still open, a turn end during a read), and `HEAD` can move between a list and a patch. If a patch re-resolved its base or read "the latest snapshot", a row could show a patch between other commits than its list. The reading names the base and snapshot ids, which makes that state unrepresentable (Define Errors Out of Existence).

D12. **`viewFiles` and `Git.snapshot` record and return in one call** — the returned id is the one this call wrote. Reading the ref afterwards would race a concurrent write, so the atomicity exception to Command-Query Separation applies.

D13. **The working tree is a snapshot under a per-run ref** — `git diff <commit>` omits untracked files (D5), and `Git.snapshot` records them without touching the index or `HEAD` (D2). One ref per run, overwritten by each read, does not grow with refreshes. #344 deletes it with the rest of the run's folder.

D14. **Base resolution lives in `Checkpoints`** — it owns the ref layout, and `SinceSessionStart` reads turn 1's start ref, so another module would have to know the ref layout too.

D15. **Missing bases are states, not errors** — `NoTurns`, `NoBaseBranch` and `NoCommits` are normal for a fresh run, a repo with no `main`, or an empty repo, and the panel shows each as a line of text (Define Errors Out of Existence).

D16. **Refresh re-subscribes** — a new subscription already takes a new reading, so the Refresh button needs no extra call. Each turn boundary costs one snapshot per subscribed view; the panel subscribes to one view at a time.

### Rejected Alternatives

**Diff the base against the live working tree with `git diff <base>`** — rejected: omits untracked files (D5).

**Return base and snapshot commit ids and have `GetFileDiff` take `{ from, to }`** — rejected: the renderer would choose arbitrary commits and depend on the snapshot mechanism.

**Patches diff the latest snapshot under the ref, or re-resolve the base** — rejected in rounds 1 and 2: overlapping reads, or a moved `HEAD`, make the list and the patch disagree.

**Separate `readWorkingTree` and `viewFiles(…, reading)`** — rejected in round 2: callers had to call them in order, and the reading still did not pin the base.

**A file watcher** — rejected by the user in Understand: refresh on open, turn end and the Refresh button.

**`merge-base` through `Git.log`** — rejected: `git log` cannot compute a merge-base; a seam member is needed.

### Tests

- `plugins/dia-git/git.test.ts`: `snapshot` returns the id `rev-parse <ref>` prints; `mergeBase` returns the fork commit for two branches, and `None` for two unrelated roots.
- `plugins/dia-checkpoints/checkpoints.test.ts`: criteria 1–4 over real temporary repos, including that `git status --porcelain`, `HEAD` and the index file are unchanged after `viewFiles`, that a patch of a reading is unchanged after a commit moves `HEAD`, that `turns` does not list the `working-tree` ref, and that a patch of an earlier reading is unchanged after a later reading.
- `plugins/dia-checkpoints/host.test.ts`: criterion 5 for each view; a publish for the run re-emits the view; `GetFileDiff` with a `reading` of `--output=x` fails with `PluginCallInvalid`; an unknown run id reports `ViewUnavailable`.
- `plugins/dia-checkpoints/changes-panel.test.ts`: existing pure-function tests stay.

## Pruning deleted runs' records (#344)

Issue: draekien/dia#344 (replaces #138). Before this change D6 kept every run's refs: on 2026-12-05 the main dia checkout held 213 refs under `refs/dia/checkpoints`, which `git gc` keeps and `git log --all` lists. Scope: `dia-runs` (`run-registry.ts`), the `Runs` and `Git` kernel seams, `dia-git` and `dia-checkpoints`. No user-facing surface.

### Success criteria

1. `Runs.retire(runId, 'deleted')` publishes `RunDeleted { runId, sourceDirectory }` on `Runs.changes` after the row is removed; `retire(runId, 'archived')` and `retire(unknownId, 'deleted')` publish no `RunDeleted`. (Test: `plugins/dia-runs/run-registry.test.ts`.)
2. `Git.deleteRefs(cwd, refs)` deletes exactly the named refs and leaves every other ref. (Test: `plugins/dia-git/git.test.ts` over a real repo.)
3. A `RunDeleted` for run A deletes every ref under `refs/dia/checkpoints/A/` that exists when it is handled, turn snapshots and `working-tree` alike; run B's refs in the same repository stay. (Test: `plugins/dia-checkpoints/host.test.ts` over a real repo.)
4. Records are found through `sourceDirectory`, not `cwd`, so a worktree run's repository is reached after its worktree directory is gone. (Test: `host.test.ts`, the sweep with one row whose `cwd` does not exist and whose `sourceDirectory` is the repo deletes the other run ids' records; `RunDeleted` carries only `sourceDirectory`.)
5. A `RunDeleted` whose `sourceDirectory` does not exist, or is not in a git repository, is logged at debug level, and the next event is still recorded. (Test: `host.test.ts`.)
6. At load, in each repository named by a row's `sourceDirectory`, the refs of every run id under `refs/dia/checkpoints/` that has no row are deleted, and the refs of every run with a row (archived included) stay; a repository that no row's `sourceDirectory` names keeps its refs. (Test: `host.test.ts`.)
7. In the app, deleting a thread that ran one turn in the fixture repo leaves `git -C <fixture> for-each-ref refs/dia/checkpoints/<runId>/` printing nothing. (verify-in-app.)

### Interface

#### Runs seam (`src/host/services/runs-seam.ts`)

```ts
export interface RunInfo {
  // …existing fields
  /** The directory the run was opened at (its spec's `sourceCwd`). Equals `cwd` unless the run works in a worktree; then it is the repository the worktree was made from, which outlives the run. */
  readonly sourceDirectory: string
}

/**
 * Run `runId`'s row was deleted (`Runs.retire(runId, 'deleted')`). `sourceDirectory` is the
 * directory the run was opened at (see `RunInfo.sourceDirectory`); it may no longer exist.
 */
export const RunDeleted = Schema.TaggedStruct('RunDeleted', {
  runId: Schema.String,
  sourceDirectory: Schema.String
})
/** A change to a run that plugins follow through `Runs.changes`. */
export const RunChange = Schema.Union([RunSessionChanged, RunPermissionModeChanged, RunTabRequested, RunDeleted])
```

```ts
interface Runs {
  // …existing members
  /** The id of every run with a row, including a row `list` leaves out because its stored spec cannot be read; none when the rows cannot be read at all. */
  readonly runIds: Effect.Effect<Option.Option<ReadonlyArray<string>>>
}
```

- `run-registry.ts` `list` sets `sourceDirectory: row.spec.sourceCwd`; `runIds` runs `SELECT run_id FROM runs` (`run-rows.ts` `ids`). `retire(…, 'deleted')` reads the row, removes it whether or not it could be read, and publishes `RunDeleted` only when it was read. A run with no row publishes nothing.
- `pane-workspace.ts` `followRunChange` is an exhaustive `switch`; it gains a `RunDeleted` case that does nothing, because the tab owner already removed or never had the tab.
- Test fakes of `Runs` define `changes: Stream.empty` and need no change.
- `RunDeleted` and its type are exported from `src/host/plugin-api.ts` beside `RunTabRequested`.

#### Git seam (`src/host/services/git-seam.ts`)

```ts
interface Git {
  // …existing members
  /** Deletes every ref in `refs` from `cwd`'s repository, all or none; a ref that does not exist is not an error. */
  readonly deleteRefs: (cwd: string, refs: Arr.NonEmptyReadonlyArray<string>) => Effect.Effect<void, GitError>
}
```

- `plugins/dia-git/git.ts`: one `git update-ref --stdin` whose input is one `delete <ref>` line per ref. git applies a `--stdin` batch with no `start` command as one transaction (git-update-ref docs; `git.test.ts` runs a batch with one locked ref and no ref is deleted, git 2.47.1). A missing ref exits 0 (run on git 2.47.1). `GIT_MEMBERS` gains `'deleteRefs'`; `docs/designs/dia-git.md` records it.
- `PLUGIN_API_VERSION` and every `plugin.json` `api` field go from `0.0.56` to `0.0.57`.

#### Checkpoints (`plugins/dia-checkpoints/checkpoints.ts`)

```ts
interface Checkpoints {
  // …existing members
  /** Deletes every record of run `runId` from the repository of `cwd`. */
  readonly forget: (runId: string, cwd: string) => Effect.Effect<void, GitError>
  /** Deletes the records of every run in the repository of `cwd` whose id is not in `keep`, and logs the deleted run ids at info level. All or none: a `GitError` leaves every record in place. */
  readonly forgetAllExcept: (cwd: string, keep: ReadonlySet<string>) => Effect.Effect<void, GitError>
}
```

Both list `refs/dia/checkpoints/` (one run, or every run) with `Git.refs`, and call `Git.deleteRefs` only when the list is not empty. `forgetAllExcept` takes a ref's run id from its name `refs/dia/checkpoints/<id>/<rest>`; a ref under the root with no `/` after the id is left in place.

#### Host (`plugins/dia-checkpoints/host.ts`)

Inside `ctx.whenProvided([RunsKey, RunEventsKey, GitKey])`, one fiber:

1. subscribes to `RunEvents.subscribe`, which holds every event committed from then on;
2. runs one sequential `Stream.runForEach` over `Stream.merge(Stream.concat(Stream.make(Sweep), committedEvents), deletions)`, where `deletions` is `Runs.changes` filtered to `RunDeleted`:
   - `Sweep` reads `Runs.runIds` as the ids to keep, and skips the sweep with a debug log when it is none; it reads `Runs.list` and, for each distinct `sourceDirectory` (four at a time), calls `forgetAllExcept(directory, ids)` as `forgetAllExcept(...).pipe(Effect.timeout(Duration.seconds(30)), Effect.catchTags({ GitError, TimeoutError }))`, both logged at debug level, so neither ends the fiber;
   - a committed event records a snapshot as before;
   - a `RunDeleted` calls `forget(runId, sourceDirectory)`.

`Runs.changes` is `Stream.fromPubSub` and subscribes on its first pull (`docs/reasoning/2026-11-13-pubsub-stream-subscribes-on-first-pull.md`). `Stream.merge` starts pulling `deletions` when the merged stream starts, in parallel with the `Sweep` branch, so a `RunDeleted` published during the sweep is received and handled before or after `Sweep`; either order deletes the run's records. A `RunDeleted` published before that first pull is not received, and the next sweep deletes that run's records. `Runs.changes`'s JSDoc changes from "Every {@link RunChange} from now on" to "Every {@link RunChange} published after the stream is first pulled", which is what `Stream.fromPubSub` does. Alternative: a `Runs.subscribeChanges` that subscribes at once, as `RunEvents.subscribe` does (rejected: a further seam member for a window the next sweep covers).

A `GitError` from the sweep or from `forget` is logged at debug level with the directory and run id, and the fiber continues.

### Decisions

D17. **Deletion is announced on `Runs.changes`** — `dia-runs` owns run rows (ADR-0074), so it is the only module that knows a row was deleted. A `RunDeleted` change reuses the existing change stream instead of a new `Runs` member. Alternative: `dia-checkpoints` diffs `Runs.list` periodically (rejected: polling, and it cannot tell a deleted run from one never seen).

D18. **Refs are deleted through the source directory** — refs outside `refs/worktree/` are shared by every worktree of a repository (D2), and retiring a worktree run removes its worktree, so `cwd` may not exist; `sourceDirectory` is the project directory, which outlives the run.

D19. **The sweep deletes refs of every run id with no row, in each known repository, each time `Runs`, `RunEvents` and `Git` are provided** — chosen by the user in Understand to remove refs of runs deleted before #344. Accepted risk: dia profiles that keep separate run rows (installed `dia`, `dia-dev`, `dia-nightly`) and open the same repository each delete the other's refs at load, so the other profile's Changes panel shows `No changes yet` for those runs. A repository in which no row remains is not swept.

D20. **Turn snapshots, deletions and the sweep run in one fiber** — a `RunDeleted` cannot interleave with a turn snapshot of the same run (D8). A turn snapshot handled after the deletion finds no row through `Runs.list` and is skipped. The sweep runs before the first committed event is handled because it reads the run ids once: a run created after that read, whose first snapshot landed before `forgetAllExcept` listed the refs, would lose its refs as an id with no row. A slow `git` call in the sweep delays every run's recording until it ends, so each directory's sweep is interrupted after 30 s. Interrupting kills git with SIGTERM and waits for it to exit (`makeGit` sets no `forceKillAfter`), so the delay is bounded only while git honours SIGTERM. A working-tree read (D13) runs in the panel's call fiber, so a read that passed its row lookup before the deletion can write the `working-tree` ref after `forget`; the next load's sweep deletes it. The same read can rewrite a live run's `working-tree` ref that a sweep deleted, which is the ref's normal state.

D22. **The sweep keeps every run id in the table, not every run `Runs.list` reports** — `run-rows.ts` `list` leaves out a row whose `spec_json` does not decode (after a downgrade or a schema change), so a `keep` built from `Runs.list` would delete the records of runs that still exist. `Runs.runIds` reads only `run_id`. When the rows cannot be read at all, the sweep does nothing. Found by the PR's code review.

D21. **`Checkpoints` owns which refs belong to a run** — `forget` and `forgetAllExcept` keep the ref layout (D2, D13) inside `checkpoints.ts`; `host.ts` passes run ids and directories only.

### Tests

- `plugins/dia-runs/run-registry.test.ts`: criterion 1; `list` reports `sourceDirectory` for a worktree run; `runIds` lists a row whose spec cannot be read, and deleting that run removes its row.
- `plugins/dia-checkpoints/host.test.ts`: the sweep keeps the records of a run in `runIds` that `list` leaves out.
- `plugins/dia-checkpoints/host.test.ts`, `plugins/dia-inbox/host.test.ts`, `plugins/dia-run-messaging/messaging.test.ts`: their `RunInfo` fixtures gain `sourceDirectory`.
- `plugins/dia-git/git.test.ts`: criterion 2; a missing ref is not an error; a batch with one ref that cannot be deleted leaves the other refs.
- `plugins/dia-checkpoints/checkpoints.test.ts`: `forgetAllExcept` leaves a ref `refs/dia/checkpoints/x` with no run folder.
- `plugins/dia-checkpoints/host.test.ts`: criteria 3–6 over real temporary repos.

## Conversation reset (#431)

`/clear` and its aliases start a new conversation in the same run, so the run id and its turn refs survive the reset. On the stored run event `ConversationCleared`, `dia-checkpoints` calls `Checkpoints.forgetTurns(runId, cwd)` and publishes to the run's followed views. `Since session start` and `Each turn` then read as they do for a new run, and the next turn is turn 1.

D23. **A reset deletes the run's turns instead of hiding them** — the user chose that `Each turn` empties with the transcript, and that the baseline is the first prompt after the reset, as in a new run. Deleted refs stay deleted after a restart, with no extra state. A snapshot taken at the reset as a new baseline was rejected: the user chose not to list edits made between the reset and the next prompt.

D24. **`forgetTurns` keeps the `working-tree` ref** — a working-tree view rewrites that ref outside the recording fiber (D20), and `git update-ref --stdin` deletes all named refs or none.

D25. **The reset is not a `Boundary`** — `boundaries.ts` is exported and `dia-creator` reads it, and a reset neither starts nor ends a turn. `host.ts` reads `ConversationCleared` itself. The `/clear` message records a turn start before the reset (`PaneUserMessagesSent` is stored first), and the reset deletes it.

A run that was reset before this behaviour shipped keeps its earlier turns until its next reset.

## Refinement Record

**Round 1 (subagent) — applied**
- *Correctness, blocker* — `commit-tree` needs an identity; fixed author, no signing (D2).
- *Correctness, blocker* — `run` needs an environment parameter for `GIT_INDEX_FILE` (seam section).
- *Correctness, blocker* — a parked turn resumes without a new start; an end now replaces the latest end (D3).
- *Correctness, major* — an interrupt leaves a turn open; the card says so (D5).
- *Correctness, major* — steer ordering is unverified; the replace rule covers it (D3).
- *Efficiency, major* — file lists cached per finished turn (D4).
- *Performance, major* — temporary index starts as a copy of the real one (D2).
- *Deep Modules, major* — `setRef` folded into `snapshot(cwd, refs, message)`.
- *Project rules, major* — `GIT_MEMBERS`, `dia-git.md` and `git.test.ts` updates; `GitFileChange` declared once as a schema (D9).
- *Minor* — `ChangesUnavailable` and module contracts documented; "turn snapshot" naming; unbounded growth stated (D6); D3 cites where events come from.

**Round 1 — rejected**
- *Pass `--no-renames` through `diff`'s revisions* — rejected: a single-path pathspec cannot pair a rename, so the existing `diff` needs no flag (D4). Superseded: D4 now detects renames, and `diff` takes `renames`.

**Round 2 (inline) — no blocker or major finding.** Minor, rejected: the file-list cache grows with every finished turn read in the session (rejected: one entry is a few paths per turn; a later step can bound it). Rounds stopped early after round 2.

**#140 round 1 — applied**
- C1 (blocker, Define Errors Out of Existence): patches read the shared `working-tree` ref, so overlapping reads could pair a list with another snapshot's patch. `Git.snapshot` now returns the commit id; `ViewComparison` carries the reading.
- C3 (Information Hiding): the reading is documented as an opaque token; rationale rewritten.
- C2: `reading` JSDoc states that reads in different seconds differ even with no change; open rows closing on a new reading is accepted.
- C4: paired `export type` and JSDoc for every new schema.
- C5, C10: `recordsOf` skip reason made exact; file lists use `changedFiles` (renames as delete + add); patches use the literal pathspec.
- C7: a dangling `origin/HEAD` falls through to `main` / `master`.
- P1: docs updates to `dia-checkpoints.md` and `dia-git.md` listed.
- P2: `DiaRpcs` and `PROTOCOL_VERSION` unchanged, stated.
- P3: `snapshot` return change covered in `git.test.ts` and the API bump.
- P4: `viewFiles` debug log named.
- P6: `shadcn` and `impeccable` skills invoked before the panel edit.
- D1 (Command-Query Separation): `viewFiles` split into `readWorkingTree` and `viewFiles`.
- D2: `ViewUnavailable` JSDoc reworded.
- D3: per-boundary snapshot cost stated in the rationale.

**#140 round 1 — verified, no change**: C6, C8, C9, D4, D5.

**#140 round 2 — applied**
- 1 (blocker, Define Errors Out of Existence): the reading pinned the snapshot but not the base. The reading is now `<base>..<snapshot>`; `viewFiles` resolves the base, snapshots and lists in one call; `readWorkingTree` removed; `ViewComparison` carries only `reading`.
- 2 (blocker, Fail Fast): a renderer string reached git's revision arguments. `Reading` is a pattern-checked schema, so decoding rejects anything but two hex ids.
- 3: test-fake claim corrected; only `GIT_MEMBERS` and `git.ts` change.
- 4: the panel uses `followHost(PLUGIN, …)`, as `Patch` does; `ChangesPanel` has no `ctx`.
- 5: ToggleGroups are controlled and ignore an empty value.
- 6 (Command-Query Separation): rationale now cites the atomicity exception instead of claiming a pure command.
- 8: JSDoc describes purpose, not history.
- 9: `WorkingTreeChanges` JSDoc names which view reports which missing base.
- 10: gc wording made exact.

**#140 round 2 — verified, no change**: 7.

**#140 round 3 — applied**
- 1 (major, Correctness): `changedFiles` was given the reading as its second id. File lists now use `changedFiles(cwd, base, snapshot)`; patches split the reading into two revisions.
- 2 (Fail Fast): the pattern accepts only 40- or 64-character ids.
- 3 (Information Hiding): `Reading` JSDoc says consumers must not parse it.
- 4: criterion 6 for `NoCommits`; `host.test.ts` covers `ViewUnavailable` for an unknown run, and a bad reading reports `PluginCallInvalid`.

Rounds ended: budget of 3 spent; round 3 left no blocker.

**#344 round 1 — applied**
- F1 (blocker): `Runs.changes` subscribes on first pull, so subscribing "before the sweep" was not possible; the Host section now states the window (refined in round 2).
- F2 (major): working-tree reads run outside the recording fiber and can rewrite `working-tree` after `forget`; D20 states it and the next sweep covers it.
- F3 (major): `RunInfo` fixtures in three test files gain `sourceDirectory`.
- F4 (major): `sourceDirectory` JSDoc names the spec's `sourceCwd`; `RunDeleted` says the directory "may" no longer exist.
- F5–F8 (minor): unnamed repositories keep refs (criterion 6); D6 states the cross-profile loss; `forgetAllExcept` is all or none; D6 no longer names the ref layout; criterion 1 covers retiring an unknown run.

**#344 round 1 — partly applied**
- F1's proposed `Stream.merge(Stream.make(Sweep), …)` order: rejected as stated, because a merge branch is pulled in its own fiber and the order gave no guarantee; round 2 replaced it.

**#344 round 2 — applied**
- 1 (major): D20 states why the sweep precedes snapshots, and the sweep has a per-directory timeout.
- 2 (major): the gap covered the whole sweep; `deletions` is now a top-level `Stream.merge` branch that pulls during the sweep, and `Runs.changes`'s JSDoc is corrected.
- 3–6 (minor): `forgetAllExcept` returns `void` and logs (Command-Query Separation); stray refs under the root are left; the all-or-none batch is marked unverified with a test; D6 drops the reopened-panel claim; D19 says "each time … are provided".

**#344 round 3 — applied (minor only; rounds stopped)**
- 1: the 30 s bound holds only while git honours SIGTERM.
- 2: `TimeoutError` and `GitError` are caught per directory.
- 3: D6 cites `gc.pruneExpire` instead of "its own schedule".
- 4: D6 says the sweep repeats on plugin reload.
- Verified in round 3: Effect v4 `Stream.merge` forks both sides (`Channel.merge`), and `Effect.timeout` closes `makeGit.run`'s scope, which kills the child process.

**#344 escalated — settled by the user in Understand**
- D19: a second dia profile on the same repository loses its records to the sweep. The user chose the startup sweep knowing this.
