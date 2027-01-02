# Worktree leftover directories

Status: accepted. Builds on the `worktree-ledger` design spec (deleted, in git history) (ADR-0073). PR 1 of a two-PR stack; PR 2 (`feat/worktree-lock-holders`) adds the lock-holder lookup and is out of scope here.

## Name and Purpose

The `worktrees` plugin tracks every worktree directory that git has released but whose files could not be deleted, as a `Leftover` ledger row with the failure reason, and deletes those files when the user asks, when the plugin starts, or when the worktree is released again, so that a process holding a file open no longer blocks archiving, deleting or removing a thread.

## Scope

In scope:

- `plugins/dia-git/git.ts`: `removeWorktree` runs `git -c core.fsmonitor=false worktree remove …`, so the `git status` that git runs inside a non-forced remove does not start the fsmonitor daemon (precedent `SNAPSHOT_INDEX_CONFIG`, `git.ts:51`).
- `plugins/dia-worktrees/git-ops.ts`: stop the worktree's fsmonitor daemon before each remove; list the worktrees before each remove and route a failed remove by whether git still lists the path; `LeftOnDisk`, `GitRelease`, `GitDiscard`, `RemoveDirectory`; the guarded recursive delete `deleteWorktreeDirectory`; `forceRemoveWorktree` returns `GitDiscard` or fails with `WorktreeNotDiscarded`.
- `plugins/dia-worktrees/ledger.ts`: the `Leftover` state and `reason` column, migration `2_add_leftover`; `release` takes `remove` and writes `Leftover`; `discard` writes `Leftover` for `LeftOnDisk` and passes on `forceRemoveWorktree`'s `WorktreeNotDiscarded`; new `deleteLeftover` and `retryLeftovers`; `movePaths` returns only `Active`, `NeedsDecision` and `Kept` rows.
- `plugins/dia-worktrees/calls.ts`: `Leftover`, `LeftoverNotDeleted`, `WorktreeNotDiscarded`, the `DeleteLeftover` RPC; `DiscardWorktree`'s error becomes `Schema.Union([LedgerStateChanged, WorktreeNotDiscarded])`.
- `plugins/dia-worktrees/host.ts`: `recordingGitOps` passes `git.deleteWorktreeDirectory` to `ledger.release`; `DeleteLeftover` is served as `ledger.deleteLeftover(path, git.deleteWorktreeDirectory)` inside the `whenProvided([GitKey])` block; `ledger.retryLeftovers(git.deleteWorktreeDirectory)` runs there with `Effect.forkScoped`.
- `plugins/dia-worktrees/settings-page.tsx`: the `Leftover` row (reason, "Delete files"); the toasts `Could not delete the files of <branch>` and `Could not remove <branch>`.
- `plugins/dia-worktrees/leftover-toasts.ts` (new) and `renderer.ts`: the toast when a row becomes `Leftover`.
- `src/host/services/pane-workspace.ts`: `removeWorktree` returns success for every `ReleaseOutcome`.
- `src/host/services/worktrees-seam.ts`: the `releaseWorktree` JSDoc states what `WorktreeReleased` promises.
- Tests: `git-ops.test.ts` (including the `-c` argument, through the real `git.ts`) and `git-ops-release.test.ts` (the empty-only and prune cases are rewritten; routing, guard and delete cases added; a Windows-only case holds the directory open), `ledger.test.ts`, `pane-workspace.test.ts` (the cases at `:1380` and `:1596` asserting "still on disk"), `leftover-toasts.test.tsx`, `settings-page.test.tsx`.
- Docs: the `worktree-ledger` design spec (deleted, in git history) (lines 34, 80, 120, 125, 162, 165 and the `releaseWorktree` bullets); `.impeccable/design-full.md` (the Worktrees settings page: the `Leftover` row, "Delete files", the toast; line 261: archive no longer fails on a locked file); the Implication of `docs/reasoning/2026-10-24-worktree-remove-fails-on-quit-leaves-empty-directory.md`; a new entry `docs/reasoning/2026-12-11-git-worktree-remove-unregisters-after-failed-delete.md` with its `docs/REASONING.md` line.

Out of scope: naming or ending the process that holds a file (PR 2); `DiaRpcs` and `PROTOCOL_VERSION`; the `GitOps` seam's types and `PLUGIN_API_VERSION`; deleting branches; Remove Project with `force`, which skips worktree items (`pane-workspace.ts:619`); unarchiving a thread whose worktree is `Leftover`, which fails with `WorktreeNotRestoredError` (reattach into a non-empty unregistered directory, `git-ops.ts:332-338`) until Delete files or a retry removes the directory.

## Success criteria

1. Archiving a worktree thread while a process holds a file in its clean tree archives the thread; its ledger row becomes `Leftover` with the error message as `reason`.
2. Deleting such a thread and Remove Project (without force) each leave the row `Leftover`. Discard (`DiscardWorktree`) leaves the row `Leftover` when git unregistered the tree but files stay; when git still lists the tree, Discard fails with `WorktreeNotDiscarded` and the row keeps its state. Discard never marks a row `Removed` while its directory is on disk.
3. When a row becomes `Leftover`, a toast names the branch and the owner label, and its action opens Settings › Worktrees. Archiving a thread shows the toast of `docs/designs/archive-failure-dialog.md` in its place.
4. A `Leftover` row shows `reason` and a "Delete files" action; once the lock is released, Delete files removes the directory and the row becomes `Removed`.
5. Delete files on a path that is a drive root, is the worktree's source repository or contains it, or whose `listed` is `yes` or `unknown`, deletes nothing and fails with `LeftoverNotDeleted`. The guard does not check the worktrees folder: since the `worktree-folder` design spec (deleted, in git history) a worktree stays in the folder chosen when it was created, so a `Leftover` row can be in any folder the user chose. Every caller passes a path the ledger recorded when dia created the worktree. `docs/designs/worktree-lock-holders.md` criterion 16 replaces this error with `LeftoverDeletionRefused`.
6. Each `Leftover` row is retried once each time the plugin's `Git` dependency becomes provided.
7. The seven-day cleanup does not delete `Leftover` rows.
8. `git fsmonitor--daemon stop` runs in the worktree before every `git worktree remove`, and the remove runs with `-c core.fsmonitor=false`.
9. A failed non-forced remove of a tree git still lists (modified files, or `git status` failing) deletes nothing and records `NeedsDecision`.
10. A failed remove of a directory git does not list that holds files deletes nothing and records `NeedsDecision` with 0 changed files.
11. On Windows, a git integration test keeps a process's working directory inside a clean worktree, removes the worktree, and observes that `git worktree list` no longer lists it while the directory remains.

## Interface

### `calls.ts` (plugin contract)

```ts
/**
 * A worktree git no longer lists whose directory still holds files that git checked as clean or
 * the user chose to discard; `reason` is the last deletion error.
 */
export const Leftover = Schema.TaggedStruct('Leftover', { reason: Schema.String })

export const LedgerState = Schema.Union([Active, NeedsDecision, Kept, Leftover, Removed])

/** Deleting the files of the `Leftover` worktree at `path` failed or was refused; `reason` says why. */
export class LeftoverNotDeleted extends Schema.TaggedError<LeftoverNotDeleted>()(
  'LeftoverNotDeleted',
  { path: Schema.String, reason: Schema.String }
) {}

/** git refused the forced remove of the worktree at `path` and still lists it; nothing was deleted. */
export class WorktreeNotDiscarded extends Schema.TaggedError<WorktreeNotDiscarded>()(
  'WorktreeNotDiscarded',
  { path: Schema.String, reason: Schema.String }
) {}

/**
 * Deletes the directory of the `Leftover` worktree at `path` and marks it `Removed`. Fails with
 * {@link LedgerStateChanged} when the row is not `Leftover`, and with {@link LeftoverNotDeleted}
 * when the directory could not be deleted or is not safe to delete; the row then stays `Leftover`
 * with that reason.
 */
export const DeleteLeftover = Rpc.make('DeleteLeftover', {
  payload: { path: Schema.String },
  error: Schema.Union([LedgerStateChanged, LeftoverNotDeleted])
})
```

`DiscardWorktree` keeps its payload; its error becomes `Schema.Union([LedgerStateChanged, WorktreeNotDiscarded])` (a union error has precedent at `plugins/dia-git/calls.ts:66`), and its JSDoc reads "marks it `Removed`, or `Leftover` when files stay on disk; fails with `WorktreeNotDiscarded`, leaving the row unchanged, when git still lists the worktree".

`reason` is the message of the last failed deletion, cut at its first line break, or the refusal text.

### `git-ops.ts` (plugin-internal)

```ts
/** git no longer lists the worktree, and its directory still holds files dia may delete. */
export const LeftOnDisk = Schema.TaggedStruct('LeftOnDisk', { reason: Schema.String })

/** What {@link GitCommands.releaseWorktree} reports: a {@link ReleaseOutcome}, or files left on disk. */
export type GitRelease = ReleaseOutcome | typeof LeftOnDisk.Type

/** What {@link GitCommands.forceRemoveWorktree} reports. */
export type GitDiscard = WorktreeReleased | typeof LeftOnDisk.Type

/** Deletes the directory of a released worktree; supplied by git-ops, which owns the file system. */
export type RemoveDirectory = (info: WorktreeInfo) => Effect.Effect<void, LeftoverNotDeleted>

export interface GitCommands extends Omit<GitOps, 'releaseWorktree'> {
  /**
   * Removes a worktree without `--force`. `WorktreeKept` when git refused or the files' origin is
   * unknown; `LeftOnDisk` when git unregistered it but its files could not all be deleted.
   */
  readonly releaseWorktree: (info: WorktreeInfo, paneId: PaneId) => Effect.Effect<GitRelease>
  /** The user's Discard: removes the tree even with changes; `LeftOnDisk` when files stay; fails with `WorktreeNotDiscarded` when git refused. */
  readonly forceRemoveWorktree: (info: WorktreeInfo, paneId: PaneId) => Effect.Effect<GitDiscard, WorktreeNotDiscarded>
  /**
   * Deletes the directory at `info.path` and everything in it, waiting up to 3 s for a process to
   * release it; a missing path succeeds. Fails with {@link LeftoverNotDeleted}, deleting nothing,
   * when the path is a drive root, is the source repository or contains it, or when git lists it
   * or cannot say whether it does. Pass only a path the ledger recorded for a worktree dia created.
   */
  readonly deleteWorktreeDirectory: RemoveDirectory
}
```

`listed` for a path is `yes` when `git worktree list` in `sourceRepo` succeeded and its output contains the path (compared with `comparablePath`, `git-ops.ts:290`); `no` when it succeeded without the path, or when `sourceRepo` does not exist; `unknown` for any other failed listing. `releaseWorktree` and `forceRemoveWorktree` list before every remove, because the registration cannot be read after a failed remove.

`releaseWorktree` routes a failed non-forced remove:

| `listed` before | `listed` after the failed remove | Outcome |
| --- | --- | --- |
| yes | no | `deleteWorktreeDirectory` → `WorktreeReleased`, or `LeftOnDisk` with its reason |
| yes | yes or unknown | `WorktreeKept { changedFiles }` (status count, 0 when status fails) |
| no or unknown | — | path missing → `WorktreeReleased`; empty directory → delete with the 3 s wait → `WorktreeReleased`, or `LeftOnDisk` when the delete fails; entries present → `WorktreeKept { changedFiles }`, counted with `git status` (0 when it fails) |

`forceRemoveWorktree`: exit 0 → `WorktreeReleased`; `listed` after is `yes` → run `git worktree prune` (it unregisters a tree whose `.git` file is gone) and list again; `listed` after that is `no` → `deleteWorktreeDirectory` (→ `WorktreeReleased` or `LeftOnDisk`); `yes` or `unknown` → fail with `WorktreeNotDiscarded`, reason `git worktree remove --force exited with code N`.

Both stop the fsmonitor daemon (`releaseWorktree` concurrently with its first listing) before `git worktree remove`, after any `git status` dia runs (with `core.fsmonitor=true`, `git status` starts the daemon). `LeftOnDisk` and `Leftover` values are built with `.make`. The failed-remove routing is its own function, so `releaseWorktree` reads as: stop daemon, list, remove, route.

The listing guard in `deleteWorktreeDirectory` runs before every delete attempt, including each retry within the 3 s wait, so a `git worktree add` into the path during the wait stops the delete. It is a second check. The primary proof is the row's state: only a `LeftOnDisk` outcome writes `Leftover`. A path that git prints differently (8.3 short name, junction) compares as "not listed", which is why the guard does not stand alone.

### `ledger.ts`

```ts
interface Ledger {
  /**
   * Runs `release` and records its outcome (`Removed` for released, `NeedsDecision` for kept,
   * `Leftover` for `LeftOnDisk`, which returns `WorktreeReleased`) when the worktree is `Active`,
   * has no row, or is `Removed` but its directory is still on disk. A missing row is adopted under
   * `Pane <paneId>` for every outcome but released. On a `Leftover` row it runs `remove` instead
   * of `release` (a second release would find no proof and record `NeedsDecision`), writes
   * `Removed` or the new reason, and returns `WorktreeReleased` either way. Otherwise it returns
   * the recorded outcome without running `release`.
   */
  readonly release: (info: WorktreeInfo, paneId: PaneId, release: Effect.Effect<GitRelease>, remove: RemoveDirectory) => Effect.Effect<ReleaseOutcome>
  /**
   * Runs `forceRemove` on a `NeedsDecision` or `Kept` worktree and marks it `Removed`, or
   * `Leftover` for `LeftOnDisk`. Fails with {@link LedgerStateChanged} when the row is in any
   * other state or absent, and with `forceRemove`'s `WorktreeNotDiscarded`, leaving the row unchanged.
   */
  readonly discard: (path: string, forceRemove: (info: WorktreeInfo, paneId: PaneId) => Effect.Effect<GitDiscard>) => Effect.Effect<void, LedgerStateChanged | WorktreeNotDiscarded>
  /**
   * Runs `remove` on a `Leftover` worktree: `Removed` on success. On failure it writes the new
   * reason to the row, then fails, so the row always shows the latest error. Fails with
   * {@link LedgerStateChanged} when the row is in any other state or absent.
   */
  readonly deleteLeftover: (path: string, remove: RemoveDirectory) => Effect.Effect<void, LedgerStateChanged | LeftoverNotDeleted>
  /** Runs {@link Ledger.deleteLeftover} on every `Leftover` row, one row at a time so the 3 s waits do not overlap; never fails. */
  readonly retryLeftovers: (remove: RemoveDirectory) => Effect.Effect<void>
}
```

`release`'s `Leftover` branch and `deleteLeftover` share one helper that runs `remove` under the caller's lock and writes `Removed` or the new reason; `changeState` cannot express "write, then fail". `write` always writes `reason` (null unless `Leftover`). `Row`, `stateOf` and `write` gain the `reason` column.

### `leftover-toasts.tsx` (renderer)

```ts
/**
 * The entries of `next` that are `Leftover` and were in another state, or absent, in `previous`.
 * Pass `undefined` as `previous` for the first list, which returns no entries.
 */
export const newLeftovers: (previous: ReadonlyArray<LedgerEntry> | undefined, next: ReadonlyArray<LedgerEntry>) => ReadonlyArray<LedgerEntry>

/**
 * Forks, in the surrounding scope, a follower of `WatchWorktrees` for `ctx`, and returns at once.
 * `None` emissions keep the previous list; the first `Some` list is the baseline and toasts
 * nothing. A stream failure is logged at warning level and ends the follower.
 */
export const toastNewLeftovers: (ctx: Pick<PluginServices, 'name'>) => Effect.Effect<void, never, Scope.Scope>
```

Toast: title `Worktree folder still on disk`, `timeout: 0` (it stays until dismissed or until the row leaves `Leftover`, when the follower closes it, so a user who returns later still sees it), description `<branch> (<owner label>)` (the reason, often a long path, stays on the Settings row: the toast's action sits beside the description and leaves it about 110 px wide), `actionProps: { children: 'Open Worktrees settings', onClick }` (as `plugins/dia-threads/background-retirement.ts:109` uses it) calling `openSettings({ plugin: WORKTREES_PLUGIN, id: 'worktrees' })`.

### `settings-page.tsx`

`STATE_VIEW.Leftover = { name: 'Files left', word: 'left on disk', fill: 'half' }`. The reason shows in the row's fact column (truncated, full text in `title`). The actions menu shows for `Leftover` with one item, "Delete files"; `docs/designs/worktree-lock-holders.md` replaces that menu with a "Delete files" button on the row. A `LeftoverNotDeleted` failure toasts `Could not delete the files of <branch>` with the reason; a `WorktreeNotDiscarded` failure toasts `Could not remove <branch>` with the reason. The impeccable and shadcn skills run before this UI work (`src/renderer/CLAUDE.md`).

### `pane-workspace.ts`

After `releaseWorktree` returns `WorktreeReleased` or `WorktreeKept`, `removeWorktree` returns `Option.none` without checking the directory again. On a failed `withGitOps` it keeps the second `stillThere` check and returns `Some` only while the directory exists; the plugin-not-loaded failure is unchanged. The text `The worktree directory is still on disk` is deleted.

## Key Data Structures

Table `worktrees` after migration `2_add_leftover`. SQLite cannot alter a `CHECK`, so the migration issues four `sql.unsafe` calls, which `openDatabase` runs in one transaction with the other pending migrations (`src/host/services/database.ts`, `openDatabase` JSDoc): create `worktrees_v2`, `INSERT INTO worktrees_v2 SELECT …, NULL AS reason, … FROM worktrees`, `DROP TABLE worktrees`, `ALTER TABLE worktrees_v2 RENAME TO worktrees`. `1_create_worktrees` stays unchanged.

```sql
CREATE TABLE worktrees_v2 (
  path TEXT PRIMARY KEY, branch TEXT NOT NULL, source_repo TEXT NOT NULL,
  pane_id TEXT NOT NULL, label TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('Active','NeedsDecision','Kept','Leftover','Removed')),
  changed_files INTEGER, reason TEXT, updated_at INTEGER NOT NULL,
  CHECK ((state IN ('NeedsDecision','Kept')) = (changed_files IS NOT NULL)),
  CHECK ((state = 'Leftover') = (reason IS NOT NULL))
)
```

State transitions added or changed by this spec:

| From | Event | To |
| --- | --- | --- |
| `Active`, no row, `Removed` on disk | release → `LeftOnDisk` | `Leftover` |
| `NeedsDecision`, `Kept` | Discard → `LeftOnDisk` | `Leftover` |
| `NeedsDecision`, `Kept` | Discard, git still lists it | unchanged; `WorktreeNotDiscarded` |
| `Leftover` | Delete files, retry, or release succeeds | `Removed` |
| `Leftover` | Delete files, retry, or release fails | `Leftover` (new `reason`) |
| `Leftover` | Discard or Keep | unchanged; `LedgerStateChanged` |
| `Leftover` | reattach succeeds (into an empty or missing directory) | `Active` |

## Internal Decomposition

- **git-ops** owns git and the file system: the fsmonitor stop (precedent `folder-move.ts:18`), the listing before and after a remove, the failed-remove routing, and the guarded delete.
- **ledger** owns the rows and which state allows which operation; it never touches git or files, and receives the git-ops operations as arguments, as `discard` does today.
- **host.ts** wires the two and serves the RPCs; the retry runs with `Effect.forkScoped` inside `whenProvided([GitKey])`, so a provider reload interrupts it and the next provision starts a new one.
- **leftover-toasts** decides which ledger change shows a toast; **settings-page** owns the row view.
- **PaneWorkspace.removeWorktree** no longer checks the directory after a release.

Every new operation logs through Effect's logger: the routing branch taken, each refusal with its reason, each deletion's final outcome, and `retryLeftovers`' row count and failures.

## Design Rationale

**A ledger state, not a failed archive.** Archiving a thread depends on git having released its worktree, not on the file system having deleted it. Keeping the thread blocked on a lock only the user can clear repeated the same failure on every retry (`pane-workspace.ts:576-581`). A `Leftover` row moves the remaining work to the plugin that owns worktree directories. The cost: unarchiving such a thread fails until the directory is gone, where before the archive itself failed.

**The seam stays `ReleaseOutcome`.** Callers of `GitOps.releaseWorktree` (`PaneWorkspace`, `dia-runs`, including runs the org plugin starts) treat a released tree as done; none would act on "files left on disk". `LeftOnDisk` stays inside the plugin (Information Hiding), so `PLUGIN_API_VERSION` and every `plugin.json` stay unchanged.

**Recursive delete only on proof that git checked the tree.** In git's `builtin/worktree.c` `remove_worktree` (read from `git/git` master; the local git is 2.47.1), every refusal (locked, validation, dirty tree, failed `git status`) is a `die()` before anything is deleted, and once `check_clean_worktree` passes git deletes the working tree and then the registration even when the first deletion failed ("continue on even if ret is non-zero, there's no going back from here"). So "listed before, not listed after a failed non-forced remove" proves git found the tree clean; criterion 11 checks it on Windows. `releaseWorktree` deletes recursively only then; a tree git still lists goes to `NeedsDecision`, and a directory with no such proof is deleted only if empty. A `Leftover` row therefore always holds files git checked or the user discarded, which makes Delete files and the retries safe under ADR-0073's "No worktree removal may delete modified or untracked files without the user's decision".

**The fsmonitor daemon is kept off in two ways.** dia stops it before the remove, and the remove runs with `-c core.fsmonitor=false` because git's own clean check runs `git status`, which would start it again.

**Rows from earlier versions are not migrated.** A row written before this change can be `Removed` while a non-empty, unlisted directory remains (the old release returned `WorktreeReleased` after a failed prune; the old Discard marked `Removed` regardless). The ledger re-runs release for such a row; with no proof that git checked the files, release records `NeedsDecision` with 0 changed files, the archive succeeds, and Discard (`git worktree remove --force` fails with "is not a working tree", the path is not listed) deletes the directory. Turning those rows into `Leftover` would delete files nothing proved clean.

**The toast comes from the ledger stream.** Every path that produces a `Leftover` reaches the ledger; one renderer follower covers them all without a `DiaRpcs` change. The first list is a baseline, so rows already `Leftover` at start do not toast again, and a re-subscription diffs against the last list.

**`deleteLeftover` writes the new reason before failing.** The row then always shows the latest error, whether it came from the user's action, a release, or a retry. It writes and fails under one lock, the same reason `release` both writes and returns.

**`forceRemoveWorktree` reports `LeftOnDisk` as a value and a tree git still lists as the `WorktreeNotDiscarded` failure.** Every caller passes the refusal on to the user unchanged, so it is a failure, not an outcome for the ledger to interpret.

**`movePaths` skips `Leftover` rows.** Their directories are unregistered, so `git worktree repair` on them would fail and could fail the call for the other paths.

## Rejected Alternatives

**A `WorktreeLeftOnDisk` `ReleaseOutcome` on the seam** — every caller would map it to success; it changes the plugin API version for no caller behaviour.

**`ArchiveTab`/`DeleteTab` returning the leftover path for a `dia-threads` toast** — the user chose the ledger stream: the reply route changes `DiaRpcs` and misses Discard.

**Trusting a zero `git status` count after a failed remove** — `countChangedFiles` returns 0 when status fails (`git-ops.ts:238-242`), so it cannot prove a tree clean.

**Keeping `git worktree prune` in the release path** — a registered tree whose directory is missing is removed by `git worktree remove` itself (`file_exists(wt->path)` is false, so it deletes only the registration), and a failed prune left files the ledger did not track.

## Refinement Record

**Round 1 — Applied**
- *Correctness* (blocker) — the safety argument relied on `countChangedFiles`, which maps a failed status to 0. Replaced with listed-before/listed-after routing, verified in git's `remove_worktree`.
- *Correctness* (blocker) — a failed prune returned `WorktreeReleased` with files left. Prune removed from the release path.
- *Correctness* (major) — guard failure modes: strict descendant with `comparablePath`, missing `sourceRepo`, other listing failures refuse.
- *Correctness* (major) — criterion 2 limited to Remove Project without force.
- *Correctness* (major) — the `removeWorktree` change specified exactly.
- *Correctness* (major) — `toastNewLeftovers` forks, handles `None` and stream failure.
- *Correctness* (minor) — `forkScoped` retry; ledger facts; four-statement migration; org reaches `releaseWorktree` through `dia-runs`; reattach row; fsmonitor precedent.
- *Project rules* (major) — tests and the stale 2026-10-24 reasoning entry in Scope; new reasoning entry.
- *Project rules* (major) — settings row specified; impeccable and shadcn skills named.
- *Project rules* (minor) — ledger members as JSDoc; logging; `reason` contract.
- *Names as Documentation* (major) — git-ops' `deleteLeftover` renamed `deleteWorktreeDirectory`.
- *Define Errors Out of Existence* (minor) — `forceRemoveWorktree` returns a value union.
- *CQS* (minor) — `deleteLeftover`'s write-then-fail justified.
- *Minimize Complexity* (minor) — `retryLeftovers` processes rows sequentially.

**Round 1 — Rejected**
- *Correctness* (major) — "limit the start retry to directories with no file newer than `updatedAt`". Rejected: a `Leftover` row holds only files git checked as clean or the user discarded; a file written into a leftover folder after release is not a case the ledger tracks.
- *Correctness* (minor) — "criterion 8 is unverified". Kept: it states that the call happens, which a test observes.

**Round 2 — Applied**
- *Correctness* (blocker) — Discard of a tree git still lists wrote an unclearable `Leftover`. Added `StillListed` and `WorktreeNotDiscarded`.
- *Correctness* (major) — a failed listing after the remove counts as listed.
- *Correctness* (major) — the listing guard named as a second check; a missing `sourceRepo` detected by existence.
- *Correctness* (major) — `fs.remove` with `force: true` (`effect/src/FileSystem.ts:285-293`) makes a missing path succeed.
- *Correctness* (major) — rows from earlier versions documented.
- *Project rules* (major) — the `release` signature change carried into host.ts; `RemoveDirectory` exported with JSDoc.
- *Project rules* (minor) — `.make` for tagged values.
- *Correctness* (minor) — toast action and migration transaction cited.
- *Correctness* (minor) — fsmonitor stop placed after any `git status`.

**Round 3 — Applied**
- *Correctness* (major) — `listed` defined once (yes/no/unknown, missing `sourceRepo` is `no`), so Discard of a worktree whose repo is gone deletes instead of failing forever.
- *Correctness* (major) — routing row for an unlisted directory covers a missing path and a failed empty-directory delete; criterion 10 added.
- *Correctness* (major) — `-c core.fsmonitor=false` on `git worktree remove` covers the status git runs inside the remove.
- *Project rules* (major) — `deleteWorktreeDirectory` JSDoc no longer describes its mechanism.
- *Project rules* (major) — stale lines in the `worktree-ledger` design spec (deleted, in git history) and `.impeccable/design-full.md` added to Scope.
- *Correctness* (major) — Scope lists every Interface change.
- *Correctness* (minor) — transition table covers `StillListed`, Discard/Keep on `Leftover`, and reattach into a missing directory.
- *Correctness* (minor) — `removeWorktree` keeps its second `stillThere` check on a failed `withGitOps`; the two tests named.
- *Correctness* (minor) — unarchive of a `Leftover` thread named in Out of scope and the Rationale.
- *Correctness* (minor) — Purpose includes the re-release path and no longer claims "never fails".
- *Correctness* (minor) — `movePaths` skips `Leftover` rows.
- *Minimize Complexity* (minor) — one shared helper for `release`'s `Leftover` branch and `deleteLeftover`.
- *Project rules* (minor) — `discard` JSDoc keeps its `LedgerStateChanged` sentence.
- *Single Abstraction Level* (minor) — listing before every remove stated; routing is its own function.
- *Correctness* (minor) — criterion 6 says "each time `Git` becomes provided".
- *Fail Fast* (minor) — criterion 11: a Windows integration test of git's unregister-after-failed-delete behaviour.

**Round 3 — Rejected**
- *Correctness* (minor) — "the git claims are cited from memory; mark them unverified". Rejected: they were read from `builtin/worktree.c` on `git/git` master during round 1 and are quoted in the Rationale; criterion 11 checks them against the local git on Windows.
- *Information Hiding* (minor) — "pass `ReleaseSteps { release, remove }` as one parameter". Rejected: host.ts is the only caller, and two parameters name each step at the call site.
