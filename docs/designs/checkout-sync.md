# Checkout sync

Decision: ADR-0106.

**Scope:** module. A new plugin `dia-checkout-sync` (host and renderer entries), two new methods on the `Git` seam (`src/host/services/git-seam.ts`) implemented in `dia-git` (`fastForward`, and later `createMissingRemoteHead`), a `PLUGIN_API_VERSION` bump with each, followed by every `plugin.json` `api` field, and a glossary entry.

**Purpose:** keep each project's checkout at its `origin` default branch without the user pulling: fetch `origin` when the plugin starts and on an interval, fast-forward the checkout when that cannot lose or disturb work, and show the result in the status bar.

A project's *checkout* is the project's own directory (`Project.directory`, `src/shared/domain/project.ts:32`), as opposed to a worktree made from it. New worktrees already start from a freshly fetched `origin/<base>` (`fetchRemoteOf`, `plugins/dia-worktrees/git-ops.ts:185-203`, called at `:212`). This plugin keeps the checkout's own checked-out default branch current; threads without a worktree, the file list and the branch picker read it.

## Success criteria

Tests run real `git` in temporary directories and stub `Runs`; none reaches the Claude SDK (`.claude/rules/tests-run-without-claude.md`).

| # | Criterion | Proof |
| --- | --- | --- |
| 1 | A clean checkout on `main`, 2 commits behind `origin/main`, with no busy run in it, is at `origin/main`'s commit after a sync, and its outcome is `FastForwarded { commits: 2 }` | test + app |
| 2 | A checkout with a tracked change is not moved; outcome `Skipped { reason: TrackedChanges }` | test |
| 3 | A checkout that a busy run's `cwd` names (a turn in progress, or a background task running) is not moved; outcome `Skipped { reason: ThreadRunning }` | test |
| 4 | A checkout on `feature-x` while `origin/HEAD` is `origin/main` is fetched and not moved; outcome `Skipped { reason: OffDefaultBranch }` | test |
| 5 | A checkout with commits `origin/main` lacks is not moved; outcome `Skipped { reason: LocalCommits }` | test |
| 6 | A fetch that fails gives `Failed` for that project, and the other projects of the same sync still sync | test |
| 7 | An untracked file that the fast-forward would overwrite leaves the checkout and the file unchanged; outcome `Failed` with git's message | test |
| 8 | A sync runs when syncing starts, then every interval after the previous sync ends. `SyncOff` runs none. Saving a new schedule takes effect without a restart and starts a sync at once | test (`TestClock`) |
| 9 | The status bar shows `Checkouts: 2 synced, 1 skipped`; its tooltip lists each project's outcome and time; clicking it opens Settings › Checkout sync | component test + app |
| 10 | The schedule is saved to `<dataDir>/settings.json` and is the schedule after a restart | test + app |
| 11 | A project with `isGitRepo: false` gets no result and does not change the status bar, and a project that stops being a git repository or leaves the workspace loses its result | test |
| 12 | Withdrawing `GitKey` stops syncing and the status shows the schedule with no projects; providing it again starts a sync at once | test |
| 13 | A schedule change while a fast-forward runs lets the fast-forward finish and records its `FastForwarded` result | test |
| 14 | A checkout with no `origin` gives `NoRemote`; a detached HEAD gives `Skipped HeadDetached`; a missing `origin/HEAD` that cannot be created (`followRemoteHEAD` is `never`, or `origin` advertises no `HEAD`), or a dangling one, gives `Skipped NoDefaultBranch`; a missing one that can be created is created and the checkout syncs | test |
| 15 | A fetch that runs past `FETCH_TIMEOUT` gives `Failed { message: 'fetch timed out after 2 minutes' }` | test (`TestClock`) |
| 16 | While the host entry is not serving, the status entry renders nothing and the settings select is disabled | component test |

## Interface

### Git seam (`src/host/services/git-seam.ts`)

```ts
/**
 * Moves the branch checked out at `cwd` forward to `rev` and updates the files, when the branch's
 * commit is an ancestor of `rev`. Fails without changing anything when the move is not a
 * fast-forward, or when it would overwrite a local file.
 */
readonly fastForward: (cwd: string, rev: string) => Effect.Effect<void, GitError>
```

- `dia-git` implements it as `git merge --ff-only <rev>` (`plugins/dia-git/git.ts`). `Git.merge` cannot be reused: it passes `--no-ff` and makes a merge commit (`git.ts:445`).
- `'fastForward'` is added to `GIT_MEMBERS` (`git-seam.ts:274`), which `isGit` checks.
- `plugins/dia-git/git.ts:332` is the only object implementing the full `Git`; test fakes (`plugins/dia-worktrees/ledger.test.ts:642` returns `GitCommands`, `plugins/dia-creator/creator-threads.test.ts:80` is a partial cast) need no change. `fastForward` is tested with the real `makeGit`, as `plugins/dia-git/git.test.ts` does.
- Adding a method changes the plugin context, so `PLUGIN_API_VERSION` (`src/shared/plugin/manifest.ts:24`) is incremented by one patch version and every `plugins/*/plugin.json` `api` field follows it (`manifest.ts:18-19`).

```ts
/**
 * Creates `refs/remotes/<remote>/HEAD` in `cwd` from the remote's advertised `HEAD` when it is
 * not set, unless `remote.<remote>.followRemoteHEAD`, or else `fetch.followRemoteHEAD`, is
 * `never`. An existing symbolic ref is left unchanged, even when it names a deleted branch. Contacts the
 * remote only when the ref is missing. Succeeds without creating it when git cannot set one from
 * the remote (the remote advertises no `HEAD`, several candidates, or its default branch is not
 * fetched); read the result with {@link Git.remoteHead}. Fails when the remote cannot be reached.
 */
readonly createMissingRemoteHead: (cwd: string, remote: string) => Effect.Effect<void, GitError>
```

- Added after the plugin shipped, with `PLUGIN_API_VERSION` 0.0.62. A repository that was never cloned (`git init`, `git remote add`, `git push -u`) has no `origin/HEAD`; Git before 2.48 does not create one during a fetch, so step 3 skipped it on every sync.
- It does what Git's `fetch.followRemoteHEAD=create` does: "Create `remotes/<name>/HEAD` if a ref exists on the remote, but not locally. An existing symbolic-ref will not be touched." (`Documentation/config/fetch.adoc` in `git/git`). `warn` "Behaves like create if the local symbolic-ref doesn't exist" (same file), `warn-if-not-<branch>` behaves like `warn` (`config/remote.adoc`), and `always` creates it, so only `never` stops creation. dia compares the value to `never` exactly; whether Git ignores case here is unverified.
- `dia-git` runs `git remote set-head <remote> --auto`. Exit 1 means git could not choose one remote `HEAD`: `set_head` in `builtin/remote.c` reports "Cannot determine remote HEAD", "Multiple remote HEAD branches" and "Not a valid ref" through the same `result |= error(...)` at `v2.47.1` and `master`; observed with an empty bare remote on git 2.47.1. Exit 128 (remote unreachable) is a `GitError`.
- It is a command with no result; `remoteHead` stays the query, and its other readers (`plugins/dia-git/branches.ts`, `plugins/dia-checkpoints/checkpoints.ts`) do not contact the remote. It is not folded into `fetch`, which `plugins/dia-meta/meta-push.ts` and `plugins/dia-worktrees/git-ops.ts` also call.
- Because Git 2.48 and later create the ref during the fetch, its tests call it directly in `plugins/dia-git/git.test.ts`.

### Shared contract (`plugins/dia-checkout-sync/calls.ts`, listed in `plugin.json` `exports`)

Every export has its own JSDoc stating what it is and how to use it. Types derive from schemas (`export type X = typeof X.Type`). Every tagged struct is a named export, so values are built with `.make`.

```ts
/** The schedule value that turns syncing off. */
export const SyncOff = Schema.TaggedStruct('SyncOff', {})
/** The schedule value that syncs every project's checkout every `minutes` minutes. */
export const SyncEvery = Schema.TaggedStruct('SyncEvery', { minutes: Schema.Literals([5, 15, 30]) })
/** When dia syncs project checkouts: never, or every 5, 15 or 30 minutes. */
export const SyncSchedule = Schema.Union([SyncOff, SyncEvery])
/** The plugin's saved settings. */
export const CheckoutSyncSettings = Schema.Struct({ schedule: SyncSchedule })
/** The settings before the user saves any: sync every 5 minutes. */
export const DEFAULT_CHECKOUT_SYNC_SETTINGS = CheckoutSyncSettings.make({ schedule: SyncEvery.make({ minutes: 5 }) })

/** An integer greater than 0. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

/** Skip reason: `origin/HEAD` is not set, or names a branch `origin` no longer has. */
export const NoDefaultBranch = Schema.TaggedStruct('NoDefaultBranch', {})
/** Skip reason: the checkout has no branch checked out. */
export const HeadDetached = Schema.TaggedStruct('HeadDetached', {})
/** Skip reason: the checkout has `branch` checked out, not `defaultBranch`. */
export const OffDefaultBranch = Schema.TaggedStruct('OffDefaultBranch', { branch: Schema.String, defaultBranch: Schema.String })
/** Skip reason: a tracked file has changes, staged or not. */
export const TrackedChanges = Schema.TaggedStruct('TrackedChanges', {})
/** Skip reason: a busy run works in the checkout. */
export const ThreadRunning = Schema.TaggedStruct('ThreadRunning', {})
/** Skip reason: the checkout has `ahead` commits the default branch on `origin` does not. */
export const LocalCommits = Schema.TaggedStruct('LocalCommits', { ahead: PositiveInt })
/** Why a sync left a checkout where it was. */
export const SkipReason = Schema.Union([NoDefaultBranch, HeadDetached, OffDefaultBranch, TrackedChanges, ThreadRunning, LocalCommits])

/** Outcome: the checkout was already at `origin`'s default branch. */
export const UpToDate = Schema.TaggedStruct('UpToDate', {})
/** Outcome: the checkout moved forward by `commits` commits. */
export const FastForwarded = Schema.TaggedStruct('FastForwarded', { commits: PositiveInt })
/** Outcome: the sync fetched or checked the checkout and did not move it, for `reason`. */
export const Skipped = Schema.TaggedStruct('Skipped', { reason: SkipReason })
/** Outcome: a git command failed; `message` is git's error with URL credentials redacted. */
export const Failed = Schema.TaggedStruct('Failed', { message: Schema.String })
/** Outcome: the checkout has no `origin` remote, so there is nothing to sync from. */
export const NoRemote = Schema.TaggedStruct('NoRemote', {})
/** What one sync did to one checkout. */
export const SyncOutcome = Schema.Union([UpToDate, FastForwarded, Skipped, Failed, NoRemote])

/** One sync of one project as the host keeps it: when it ended, as epoch milliseconds, and its outcome. */
export const SyncRecord = Schema.Struct({ at: Schema.Number, outcome: SyncOutcome })
/** A project's last sync as the status shows it, built when the status is emitted: `name` is the project's current `displayName`. */
export const ProjectSyncResult = Schema.Struct({ projectId: ProjectId, name: Schema.String, at: Schema.Number, outcome: SyncOutcome })
/** What the status bar shows: the schedule, and the last sync of each user project that has had one, in workspace order. */
export const CheckoutSyncStatus = Schema.Struct({ schedule: SyncSchedule, projects: Schema.Array(ProjectSyncResult) })

/** Streams the status now and after each change. */
export const FollowCheckoutSync = Rpc.make('FollowCheckoutSync', { payload: {}, success: CheckoutSyncStatus, stream: true })
/** Saves `settings`; syncing follows the new schedule at once. A failed write is logged and the old schedule stays. */
export const SaveCheckoutSyncSettings = Rpc.make('SaveCheckoutSyncSettings', { payload: { settings: CheckoutSyncSettings } })
```

`ctx.serve` requires a struct `payload`, `{}` for none (`src/shared/plugin/api.ts:246`). The RPC shapes follow `plugins/dia-thread-scripts/calls.ts:161-165`.

### `plugin.json`

```json
{ "name": "dia-checkout-sync", "api": "<new PLUGIN_API_VERSION>", "category": "feature",
  "host": "host.ts", "renderer": "renderer.ts", "load": "eager", "exports": ["calls.ts"] }
```

### Host entry (`plugins/dia-checkout-sync/host.ts`)

A streaming handler may use only resources of the scope that serves it, never a service held in a `whenProvided` scope (`src/shared/plugin/api.ts:263-265`). So:

- At plugin scope, `host.ts` makes the settings store, `results: SubscriptionRef<ReadonlyMap<ProjectId, SyncRecord>>`, and `projects: SubscriptionRef<ReadonlyArray<Project>>` fed from `ctx.workspace`, and serves `FollowCheckoutSync` as `Stream.zipLatestAll` (`effect/src/Stream.ts:5838`) over `settings.changes`, `SubscriptionRef.changes(results)` and `SubscriptionRef.changes(projects)`, mapped to a `CheckoutSyncStatus`. Each source emits its current value first, so every subscription starts from the current state (`src/shared/plugin/api.ts:259`). In the mapping results of projects the workspace no longer has are dropped, and `name` is the project's current `displayName`.
- Inside `ctx.whenProvided([GitKey, RunsKey], …)` it runs the sync schedule, which only writes to `results`. When either key is withdrawn the schedule is interrupted and `results` is cleared, so the status shows the schedule with no projects. Providing both again starts a sync at once.
- `SaveCheckoutSyncSettings` is served at plugin scope.

### Renderer entry (`plugins/dia-checkout-sync/renderer.ts`)

- `StatusBarItemsSlot` entry `checkout-sync`, `side: 'start'`, `order: 30`, after `version` at 20 (`plugins/dia-status-bar/renderer.ts`).
- `SettingsPagesSlot` page `checkout-sync`, label `Checkout sync`, `order: 48`, after Worktrees (46) and Terminals (47).
- `CommandsSlot` entry `checkout-sync-settings`, `order: 148`, `group: 'Settings pages'`, label `Settings › Checkout sync`, `icon: SettingsIcon`, `keywords: ['checkout', 'git', 'pull', 'fetch', 'sync']`, `searchOnly: true`, which opens the page (as `plugins/dia-terminals/renderer.ts:30-38`).

## Internal decomposition

Organised by the knowledge each file owns.

- **`sync-checkout.ts`**: the rules for one checkout. Its checks run `Effect.interruptible` and its fast-forward does not, so a caller that runs it with the write of its outcome under `Effect.uninterruptible` can stop it during the checks but never between a fast-forward and its result. `syncCheckout(git: Git, directory: string, isBusy: Effect<boolean>): Effect<SyncOutcome>`. Owns the checks and their mapping to `SyncOutcome`. Never fails: any `GitError` and the fetch timeout become `Failed`. Exports `FETCH_TIMEOUT = Duration.minutes(2)` (the value of `NETWORK_TIMEOUT` in `plugins/dia-meta/meta-push.ts:18`, which `dia-meta` does not export).
- **`settings.ts`**: `makeSyncSettings(dataDir)` reads and writes `<dataDir>/settings.json` and exposes `get`, `changes` and `save`. Same pattern as `plugins/dia-thread-scripts/settings.ts:50-79`: a missing file reads as the default with an info log, an undecodable one as the default with a warning, a failed write is logged and keeps the old value.
- **`sync-schedule.ts`**: `runSyncSchedule({ git, projects, isBusy, settings, results })` is the effect that syncs on the schedule and writes each result to `results` until it is interrupted. `projects` gives the current user projects; `isBusy: (directoryKey: string) => Effect<boolean>`.
- **`host.ts`**: wiring. User projects from `ctx.workspace` with `userProjects` (as `dia-thread-scripts/host.ts:75-84`). `isBusy(key)` takes the current busy ids from `runs.busy` (`Stream.runHead`; `runs.busy` replays its current value, `plugins/dia-runs/run-registry.ts:878`), reads `runs.list`, and returns whether a busy `RunInfo` has `directoryKey(info.cwd) === key`. `directoryKey` needs `Path.Path` (`src/host/services/project-directory.ts:9-13`); `host.ts` reads `Path.Path` once in setup and provides it, as `plugins/dia-thread-scripts/host.ts:63,90`, so `isBusy` has no requirements. A run in a worktree has its worktree as `cwd`, so it does not block its project's checkout. A run waiting for the user is not busy (`runs-seam.ts:293-298`), so it does not block either.
- **`status-entry.tsx`**, **`settings-page.tsx`**, **`renderer.ts`**: the renderer.

### `syncCheckout` checks

The order is part of the rule: each check makes the git calls after it safe or meaningful. Let `head` be `remoteHead`'s value (`origin/<name>`) and `defaultBranch` be `head` with the leading `origin/` removed (a branch name may contain `/`, so it is not split on `/`).

| Step | Check | Outcome when it stops here |
| --- | --- | --- |
| 1 | `remoteUrl(dir, 'origin')` is `None` | `NoRemote` |
| 2 | `fetch(dir, 'origin')` (prunes branches `origin` deleted), then `createMissingRemoteHead(dir, 'origin')`, fails, or the two run past `FETCH_TIMEOUT` | `Failed { message }`; timeout message `fetch timed out after 2 minutes` |
| 3 | `remoteHead(dir, 'origin')` is `None`, or `resolveCommit(dir, head)` is `None` | `Skipped NoDefaultBranch` |
| 4 | `currentBranch(dir)` is `None` | `Skipped HeadDetached` |
| 5 | current branch ≠ `defaultBranch` | `Skipped OffDefaultBranch` |
| 6 | `status(dir)` has an entry whose code is not `??` (the test in `plugins/dia-git/branches.ts:69-70`) | `Skipped TrackedChanges` |
| 7 | `isBusy` is true | `Skipped ThreadRunning` |
| 8 | `log(dir, ['--format=%H', `${head}..HEAD`])` has `n > 0` lines | `Skipped LocalCommits { ahead: n }` |
| 9 | `log(dir, ['--format=%H', `HEAD..${head}`])` is empty | `UpToDate` |
| 10 | `fastForward(dir, head)` fails | `Failed { message }` |
| 11 | none | `FastForwarded { commits }`, the line count from step 9 |

A `GitError` at any step not listed (for example `remoteUrl` failing because git cannot start) gives `Failed`.

- Step 2 creates a missing `origin/HEAD` from `origin`'s advertised `HEAD` unless `remote.origin.followRemoteHEAD`, or else `fetch.followRemoteHEAD`, is `never`, and leaves an existing one unchanged. So the default branch followed is the one recorded when the repository was cloned, `git remote set-head` last ran, or step 2 created it. If `origin` deleted or renamed that branch, the fetch prunes it and step 3 gives `NoDefaultBranch`.
- Untracked files do not stop step 6. If the fast-forward would overwrite one, `git merge --ff-only` exits 1 and changes nothing (observed on git 2.47.1), and step 10 gives `Failed`.
- Step 10 and the write of its result to `results` run as one `Effect.uninterruptible` region, so a schedule change never stops `git merge` partway and never loses a `FastForwarded` result. (On a withdrawn key the result is written and then cleared with the rest.) Every earlier step except the fetch only reads, and an interrupted fetch leaves the checkout's branch and files unchanged.
- `isBusy` is read at step 7, after the fetch, so a run that became busy during the fetch is seen. A run that becomes busy after step 7 and before the fast-forward starts is not seen.

### Schedule (`sync-schedule.ts`)

- `Stream.switchMap` over `settings.changes` (a `SubscriptionRef.changes`, which emits the current value first): `SyncOff` maps to `Stream.empty`; `SyncEvery { minutes }` maps to `Effect.repeat(syncAll, Schedule.spaced(Duration.minutes(minutes)))` as a drained stream. `Effect.repeat` (`effect/src/Effect.ts:15703`) runs `syncAll` once at once and then once per interval after the previous run ends. `Stream.switchMap` interrupts the previous inner stream on a new value (`effect/src/Stream.ts:2993`), so saving a schedule starts a sync at once.
- `syncAll` has error type `never`, so `Effect.repeat` never stops on a failure. It first removes from `results` every entry whose project is not a current user project with `isGitRepo: true`. It then reads the user projects at its start and runs `syncCheckout` for each with `isGitRepo: true`, at most 4 at a time; a project with `isGitRepo: false` gets no result. It records each result with `at` from `Clock.currentTimeMillis`.
- A project added since the last sync has no result until the next sync.
- Logs, each annotated with `projectId` where there is one: `logInfo` per sync with its counts, `logInfo` per `FastForwarded`, `logDebug` per other outcome, `logWarning` per `Failed`.

## Status bar entry

`UpToDate` and `FastForwarded` count as synced. `NoRemote` is not counted.

| Status | Rendered |
| --- | --- |
| no value from `followHost` yet, or its latest value is `None` (the host entry is not serving, `src/renderer/src/lib/plugin-messages.ts:191`) | nothing |
| schedule `SyncOff` | nothing; results of earlier syncs are not shown |
| no counted project | nothing |
| every counted project synced | `RefreshCwIcon` + `Checkouts synced` |
| otherwise | `Checkouts: ` + the non-zero counts in the order synced, skipped, failed, e.g. `Checkouts: 2 synced, 1 skipped`, `Checkouts: 1 synced, 1 skipped, 1 failed`; `CircleAlertIcon` in `text-error` when any failed, else `RefreshCwIcon` |

Tooltip, one line per project with a result, in workspace order: the project name, a colon, the outcome, and `at` formatted with `DateTime.formatLocal` and `timeStyle: 'short'`. Branch names, `origin`, `origin/HEAD`, git commands and git error text render in mono (DESIGN.md, Content-Is-Mono). No line uses a middle dot (DESIGN.md, The No Middle Dot Rule):

```
dia: pulled 3 commits at 14:05
meta: up to date at 14:05
blog: skipped, it has uncommitted changes at 14:05
docs: skipped, it is on feature-x, not main at 14:05
site: skipped, it has 1 commit not on origin at 14:05
tools: skipped, a thread is running in it at 14:05
app: skipped, origin/HEAD is not set. Run git remote set-head origin --auto at 14:05
lab: skipped, no branch is checked out at 14:05
web: failed: Could not resolve host: github.com at 14:05
old: no origin remote at 14:05
```

`pulled 1 commit` / `pulled N commits` and `1 commit` / `N commits` not on origin agree in number. Clicking the entry calls `openSettings({ plugin: 'dia-checkout-sync', id: 'checkout-sync' })` (`src/renderer/src/plugin-api.ts:183`). The entry follows `plugins/dia-status-bar/plugin-load-entry.tsx`: a `Tooltip` around a ghost `Button size="xs"`.

## Settings page

Settings › Checkout sync, with the `FolderSyncIcon` in the Settings navigation, holds one section, "Project checkouts", with one field, "Sync with origin": a select of `Every 5 minutes`, `Every 15 minutes`, `Every 30 minutes` and `Off`, and a note: "Fetches each project's origin and fast-forwards its checkout when it is on the default branch, has no uncommitted changes or unpushed commits, and no thread is running in it. Worktrees are not changed." Choosing an option calls `callHost` with `SaveCheckoutSyncSettings`. The select is controlled by the latest `FollowCheckoutSync` value, which `settings.changes` updates only after a successful write, so a failed save leaves the old option selected. While no value has arrived, or the latest is `None`, the select is disabled and shows no selection. The field uses the label-and-control grid of the Terminals page (`plugins/dia-terminals/terminal-settings.tsx`) under a `SettingsSectionHeading`; `SettingsRow` is not used, because it renders a read-only `dl` row.

## Design rationale

**One plugin owns the state and its status bar entry.** ADR-0090 states that a plugin that owns some state adds the status bar entry for that state itself. Putting the schedule in `dia-git` would make the eager git provider also own a timer, settings and UI.

**`syncCheckout` takes `isBusy`, not the runs.** The checks need one fact about runs, so the function depends on that fact only (Law of Demeter). `host.ts` builds it from `Runs`.

**`fastForward` is a `Git` method.** `plugins/dia-git/no-other-git.test.ts` keeps every git process in `plugins/dia-git/git.ts`, so the plugin cannot run `git merge` itself, and `Git.merge` always makes a merge commit.

**Outcomes are a closed union with no numeric sentinel.** `UpToDate` and `FastForwarded` are separate cases and counts are positive, so the renderer switches on `_tag` and never checks for 0 (Define Errors Out of Existence).

**The schedule is `SyncOff | SyncEvery { minutes: 5 | 15 | 30 }`.** A free number would admit 0 or negative intervals.

## Rejected alternatives

**A dia routine (`dia-schedules`).** A routine starts an agent run; each sync would cost a model turn for what a few git commands do.

**A per-project schedule.** The user chose one app-wide setting.

**`git pull --ff-only`.** It follows the branch's configured upstream, which may not be `origin`'s default branch, and it leaves no point between the fetch and the merge to check for a busy run.

**Telling an untracked file in the way apart from other fast-forward failures.** The only signal is git's stderr text, which is translated by the user's locale; the outcome stays `Failed` with git's message.

## Refinement Record

### Round 1

**Applied**
- *Correctness* (B1): `Stream.fromSchedule(Schedule.spaced(d))` first emits after `d`; the schedule now uses `Effect.repeat`, which runs once at once.
- *Correctness* (B2): `Call`/`StreamCall` do not exist; the RPCs use `Rpc.make` as `dia-thread-scripts/calls.ts`.
- *Correctness* (B3): a new `Git` method bumps `PLUGIN_API_VERSION`, every `plugin.json` `api`, `GIT_MEMBERS`, and test fakes.
- *Correctness* (B4): `NETWORK_TIMEOUT` is not exported by `dia-meta`; `sync-checkout.ts` owns `FETCH_TIMEOUT`, and a timeout maps to `Failed`.
- *Correctness* (M1): steps use `remoteHead`'s value, not a literal `origin/main`; a dangling `origin/HEAD` gives `NoDefaultBranch`.
- *Correctness* (M2): a failing `remoteUrl` is `Failed`, not `NoRemote`.
- *Law of Demeter* (M3, D3): `isBusy` is one effect built in `host.ts` from `runs.busy`, `runs.list` and `directoryKey`.
- *Project rules* (P1–P3): every tagged struct is a named export with its own JSDoc; types derive from schemas; skip reasons renamed to avoid `dia-git` exports `DetachedHead` and `UncommittedChanges`.
- *Project rules* (P4, P5, P6, P7, P8): test isolation stated; Settings command added; glossary entry in scope; logs annotated; renderer time formatting stated.
- *Define Errors Out of Existence* (D1): `UpToDate` and `FastForwarded { commits: PositiveInt }` replace `Synced { commits: Int }`.
- *Names as Documentation* (D6): `SyncInterval` → `SyncSchedule`, `ProjectSync` → `ProjectSyncResult`.
- *POLA / consistency* (D7, D8, D10, D11, m1, m3, m4, m5): `SyncOff` hides results; one label rule; settings page shape; `Git.merge --no-ff` reason; busy semantics; prune noted; citations corrected.
- *Test coverage*: criterion 7 covers the untracked-file fast-forward failure.

**Rejected**
- *m2* `Skipped UntrackedFileInTheWay`: the only signal is git's localized stderr text. Recorded under Rejected alternatives.
- *D2* temporal decomposition of `syncCheckout`: the order is the rule; stated in the section, no split.
- *D5* simpler schedule type: the draft's tagged form was kept, as the critique also concluded.

### Round 2

**Applied**
- *Correctness* (1): `FollowCheckoutSync` declares `payload: {}` (`src/shared/plugin/api.ts:246`).
- *Correctness* (2): the status stream is served at plugin scope from a plugin-scope `results` ref; the `whenProvided` scope only runs the schedule and clears `results` on withdrawal (`api.ts:263-265`).
- *Correctness* (3): only `plugins/dia-git/git.ts` implements the full `Git`; the fake-update claim is removed.
- *Correctness* (4): `fastForward` runs uninterruptibly; criterion 13 tests it.
- *Correctness* (5): only projects with `isGitRepo: true` are synced; criterion 11.
- *Correctness* (6): `isBusy` gets `Path.Path` provided in `host.ts`.
- *Correctness / project rules* (7, 8): `Effect.repeat` citation fixed, `syncAll` has error type `never`; `PositiveInt` defined with JSDoc.
- *Names as Documentation* (9): `checkout-sync.ts`/`makeCheckoutSync` renamed `sync-schedule.ts`/`makeSyncSchedule`.
- *POLA* (10): `name` is joined from the current workspace when the status is emitted.
- *Test coverage* (11): criterion 12 covers key withdrawal.

### Round 3

**Applied**
- *Correctness* (1): `followHost` emits `None` while the host entry is not serving (`plugin-messages.ts:191`); the status entry renders nothing and the select is disabled; criterion 16.
- *Consistency* (2): the settings select's save path and failed-save behaviour are stated once, with the mechanism.
- *Define Errors Out of Existence* (3): the host keeps `SyncRecord { at, outcome }`; `ProjectSyncResult` with `name` exists only in the emitted status.
- *Consistency* (4): `syncAll` removes results of projects that left the workspace or stopped being git repositories.
- *Consistency* (5): the `NoRemote` tooltip line shows its time.
- *Consistency* (6): the fast-forward and its result write are one uninterruptible region.
- *Test coverage* (7): criteria 14 and 15 cover `NoRemote`, `HeadDetached`, `NoDefaultBranch` and the fetch timeout.
- *Project rules* (8): Scope names the API version bump; the command entry has `icon`, `keywords`, `searchOnly`.
- *Wording*: the status stream is `Stream.zipLatestAll` over three replaying sources.

### Implementation

- `makeSyncSchedule(...).run` became `runSyncSchedule(...)`: the returned object had one member.
