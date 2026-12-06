# Profile location

Decides which folder an instance of dia keeps its `userData` in, and once moves the folder that an earlier version of dia used for the same build to the new location.

Scope: module (`src/main/profile.ts`), plus one field on `HostInit`, one Host step that records the move, the `verify-in-app` skill and the documents that name the old folders.

## Layout

| Build | `userData` | Earlier folder (moved on first start) |
| --- | --- | --- |
| Packaged, app name `dia-nightly` | `%APPDATA%/dia/nightly` | `%APPDATA%/dia-nightly` |
| Packaged, any other app name (stable is `dia`) | `%APPDATA%/<app name>` (unchanged; for stable `%APPDATA%/dia`) | none |
| Unpackaged, `<appPath>/.git` is not a file (main checkout) | `%APPDATA%/dia/dev` | `%APPDATA%/dia-dev` |
| Unpackaged, `<appPath>/.git` is a file (linked worktree) | `%APPDATA%/dia/dev/profiles/<basename of appPath>` | none |
| Any build started with `--user-data-dir=<dir>` | `path.resolve(<dir>)` | none |

`%APPDATA%` is `app.getPath('appData')`. `appPath` is `app.getAppPath()`. Every path is built with `node:path` `join`/`resolve`, so on Windows every path uses `\`.

## Interface

```ts
// src/main/profile.ts

/** Where one build of dia keeps its data: `userData`, the folder an earlier version used for this build (`legacy`) or null, and the lock directory `<appData>/dia/.profile.lock` every build under `<appData>/dia` holds while settling (`lock`), or null for stable and `--user-data-dir`. */
export const Profile = Schema.Struct({ userData: Schema.String, legacy: Schema.NullOr(Schema.String), lock: Schema.NullOr(Schema.String) })
export type Profile = typeof Profile.Type

/** The profile is at `userData`; `move` is the move the Host records once, or null when this build has no earlier folder. */
export const ProfileInPlace = Schema.TaggedStruct('ProfileInPlace', { userData: Schema.String, move: Schema.NullOr(PathsMoved) })
/** This launch renamed `move.from` to `move.to`, which is `userData`. */
export const ProfileMoved = Schema.TaggedStruct('ProfileMoved', { userData: Schema.String, move: PathsMoved })
/** The move failed with `message`; this launch uses the earlier folder, which is `userData`. */
export const ProfileMoveFailed = Schema.TaggedStruct('ProfileMoveFailed', { userData: Schema.String, move: Schema.Null, message: Schema.String })
/** Both folders are occupied; `move.to` (`userData`) is used, the earlier folder `move.from` is left alone. Logged as a warning on every launch while both exist. */
export const ProfileLegacyIgnored = Schema.TaggedStruct('ProfileLegacyIgnored', { userData: Schema.String, move: PathsMoved })
/** What {@link settleProfile} decided. Every variant carries the `userData` this launch uses. */
export const ProfileSettled = Schema.Union([ProfileInPlace, ProfileMoved, ProfileMoveFailed, ProfileLegacyIgnored])
export type ProfileSettled = typeof ProfileSettled.Type

/** True when `<appPath>/.git` is a file. False when it is a directory or does not exist. Never throws. */
export const isLinkedWorktree = (appPath: string): boolean

/**
 * The profile of a build, by the layout table. Pure.
 * `userDataDir` is the value of `--user-data-dir`, or "" when the switch is absent.
 */
export const profileOf = (build: {
  appData: string
  appName: string
  isPackaged: boolean
  appPath: string
  isLinkedWorktree: boolean
  userDataDir: string
}): Profile

/**
 * Puts the profile in place and returns what it decided. Synchronous and never throws, so it can
 * run at module top level before `app.setPath('userData', …)`.
 * When `profile.lock` is null it returns ProfileInPlace with move null and touches nothing.
 * Otherwise the whole procedure holds the lock directory `profile.lock` (outside every profile),
 * created with `mkdirSync`. EEXIST means another launch holds it: wait in 100 ms steps up to 10 s; a lock
 * older than 60 s is stale and removed. On timeout nothing is moved: ProfileMoveFailed when
 * legacy exists, otherwise ProfileInPlace. While holding the lock, a build whose legacy is null
 * creates its `userData` recursively, so a worktree build never creates `dia/dev/profiles/<x>`
 * during another launch's swap.
 * First, when `<userData>.profiles-moving` exists and `<userData>/profiles` does not, creates
 * `userData` recursively and renames it to `<userData>/profiles` (a swap that stopped after its
 * rename of legacy). When both exist, the aside folder is left alone.
 * Then, with "occupied" meaning userData exists and holds an entry other than `profiles`, and an
 * error from an existence check or a directory listing counting as present/occupied:
 * - legacy null → ProfileInPlace with move null.
 * - legacy missing → ProfileInPlace with move { from: legacy, to: userData }.
 * - legacy present, userData occupied, or legacy holds a `profiles` entry while userData has
 *   one → ProfileLegacyIgnored.
 * - legacy present, userData not occupied → stops the git fsmonitor daemon of each directory
 *   under `<legacy>/plugins/dia-worktrees/trees`, then:
 *   - userData missing: creates `dirname(userData)` recursively and renames legacy to userData.
 *   - userData exists holding only `profiles`, or nothing (dev worktree profiles created before
 *     the main checkout started, or an empty folder): swap — (a) rename `<userData>/profiles` to
 *     `<userData>.profiles-moving` (skipped when `profiles` is absent), (b) remove the empty
 *     userData, (c) rename legacy to userData, (d) rename `<userData>.profiles-moving` to
 *     `<userData>/profiles`. A failure at (b) or (c) undoes the earlier steps; a failed undo leaves
 *     the aside folder for the next launch's first step. A failure at (d) leaves the aside folder
 *     for the next launch's first step, and the result is still ProfileMoved.
 *   Success → ProfileMoved. A failure (mkdir, rename, or undone swap) after which legacy is gone
 *   → ProfileInPlace with the move. A failure with legacy still present → ProfileMoveFailed.
 */
export const settleProfile = (profile: Profile): ProfileSettled

/** Logs `settled`: info for ProfileInPlace and ProfileMoved, a warning for the other two. */
export const logProfileSettled = (settled: ProfileSettled): Effect.Effect<void>
```

`src/main/index.ts`, at module top level, replacing lines 49-52 and before `requestSingleInstanceLock`:

```ts
if (isDev) app.setName('dia-dev')
const appPath = app.getAppPath()
const profile = settleProfile(profileOf({
  appData: app.getPath('appData'),
  appName: app.getName(),
  isPackaged: app.isPackaged,
  appPath,
  isLinkedWorktree: isLinkedWorktree(appPath),
  userDataDir: app.commandLine.getSwitchValue('user-data-dir')
}))
app.setPath('userData', profile.userData)
```

In `whenReady`, once `runLog` uses the file logger, main runs `logProfileSettled(profile)`, and sends `profileMove: profile.move` in `HostInit`. This is the only log in the module that waits for the logger: no Effect runtime with the file logger exists at module top level, and the module does not use `console`.

`src/shared/ipc/host-process.ts`: `HostInit` gains `profileMove: Schema.NullOr(PathsMoved)`, and its JSDoc gains: "`profileMove` is the move of an earlier profile folder that the Host records once; null when this build has no earlier folder or this launch uses it." `HostInit` is not part of `DiaRpcs`, so `PROTOCOL_VERSION` does not change.

Host, `src/host/services/profile-move.ts`:

```ts
/**
 * Records `move` with PathMoves as the Host's migration `1_profile_location` (plugin `host`),
 * once. Does nothing when `move` is null or the migration has run. A PathMovesError is a
 * defect (`Effect.orDie`): the Host does not start, because a plugin data migration recorded
 * before this move would leave paths under the earlier root that no later move rewrites. Main
 * restarts a Host that exits unexpectedly (`src/main/host-process.ts:224`), so the record is
 * retried.
 */
export const recordProfileMove: (move: PathsMoved | null) => Effect.Effect<void, never, PathMoves>
```

`host-main.ts` builds `Layer.effectDiscard(recordProfileMove(init.profileMove))` provided with the same `pathMoves` layer constant the other layers use (one memoised `PathMoves`, one owner map), and merges it into `state`. It therefore runs while the Host layer is built (`host-main.ts:241`), before `HostPlugins.start()` runs any plugin data migration (`host-main.ts:258`). The order is required: `1_dia_prefix` builds its `from` under the new `userData` (`data-migrations.ts:79-85`), which matches stored paths only after the profile move has rewritten them. `data_migrations.plugin` and `migration_id` are free `TEXT` (`kernel-migrations.ts:106-111`) and `recordMove` checks no format (`path-moves.ts:109-123`). Every subscriber (`host:workspace` at `pane-workspace.ts:281`, `dia-worktrees` at `plugins/dia-worktrees/host.ts:45`, `dia-claude-code` at `plugins/dia-claude-code/host.ts:21`) receives the move on subscribe or on record, whichever is later (`path-moves.ts:36-41`).

## Design Rationale

**main reads `--user-data-dir` itself and calls `setPath`** — Electron's docs do not list `--user-data-dir` (`docs/api/command-line-switches.md`, electron 45), so its effect on `app.getPath('userData')` is unverified. Reading it with `app.commandLine.getSwitchValue` (`docs/api/command-line.md`) and passing `path.resolve` of it to `setPath` gives the same `userData` whichever way Chromium treats the switch, and makes a `cygpath -m` forward-slash path use `\` like every stored path.

**`setPath` runs before `requestSingleInstanceLock`** — the lock is scoped to `app.getPath('userData')`, and Electron says to set `userData` before requesting it (`docs/api/app.md`, `requestSingleInstanceLock`). Two dev builds with different profiles therefore hold different locks.

**Pure `profileOf`, effectful `settleProfile`** — `profileOf` owns the layout table and is tested with values for every row. `settleProfile` owns the filesystem decision and is tested against a temp directory. Neither needs Electron.

**The move is recorded through `PathMoves`** — worktree rows, agent cwds and `agent_worktrees` paths in `host.db`, git worktree links and `~/.claude/projects` folders are rewritten for a `PathsMoved` by their owners (ADR-0078). A profile move is a `PathsMoved` from the earlier root to the new root, so no owner changes.

**`move` is sent whenever this build has an earlier folder and the new folder is in use; the Host records it once** — a launch that renamed the folder and stopped before the Host recorded the move is repaired by the next launch, which sees the earlier folder missing and sends the same move. A fresh install records a move whose `from` never existed, which no owner matches. When both folders exist (an older build recreated the earlier folder), the move is sent too, so a crash-then-recreate sequence still records it; rewriting under a folder no row points to changes nothing.

**A failed rename falls back to the earlier folder for this launch** — a running older build or a git fsmonitor daemon can hold the earlier folder open on Windows. Using the earlier folder keeps every thread visible; the next start tries again. A failure after which the earlier folder is gone means a simultaneous launch moved it (the rename runs before the single-instance lock), so the result is the new folder, not a fresh earlier folder.

**fsmonitor daemons are stopped when the rename fails** — the move of a folder fails while a `git fsmonitor--daemon` watches a worktree inside it (ADR-0078, verified 2026-11-13). When the first rename fails, `settleProfile` runs `git -C <dir> fsmonitor--daemon stop` with `execFileSync` (`timeout: 5000`, `windowsHide: true`) for each directory under `<legacy>/plugins/dia-worktrees/trees`, ignoring failures, then retries the rename once. This duplicates `stopFsmonitors` (`plugins/dia-worktrees/folder-move.ts:9-21`) on purpose: that helper is an Effect over `makeGit` from the `dia-git` plugin, and this step must be synchronous at module top level, before `setPath`. The pre-ADR-0077 folder `plugins/worktrees/trees` is not handled: a profile that still has it is moved with it, and `1_dia_prefix` then moves it inside the new folder, which rewrites correctly only because `recordProfileMove` runs before `HostPlugins.start()`.

**Worktree profiles nested under `dev` are swapped, not merged** — the user chose `%APPDATA%/dia/dev/profiles/<name>`. A worktree's dev build that starts before the main checkout's creates `dia/dev`, and Windows cannot rename a folder onto an existing one. When `dia/dev` holds only `profiles`, the swap moves `profiles` aside, renames the earlier folder in, and puts `profiles` back. Any other content in `dia/dev` means it is a real profile, so the earlier folder is left alone.

**A linked worktree is detected by `.git` being a file** — a linked worktree has a `.git` file containing `gitdir: <main>/.git/worktrees/<name>`; the main checkout has a `.git` directory. A clone made with `--separate-git-dir` also has a `.git` file and gets a per-folder profile, which is acceptable. A missing `.git` (source archive) counts as the main checkout.

**Logs follow `userData`** — on Windows the default logs directory is inside `userData` and is created on the first `app.getPath('logs')` (`docs/api/app.md`, `setAppLogsPath`). `setPath('userData')` runs at module top level before any `getPath('logs')`, so nightly's `logs` moves with its profile.

**One stored path is outside `PathsMoved`** — the `claude mcp add` command that `dia-tools` hands out contains the endpoint file path under `dataDir` (`plugins/dia-tools/host.ts:26-36,84`). An outside agent registered before the move, for nightly or dev, must run the command again. The ADR states this as a known consequence; no rewrite is added.

## Unverified, checked in Verify

- Whether Electron or crashpad holds a handle on the default `userData` folder when `index.ts` top level runs. Checked without touching a real profile: a probe Electron app named `dia-probe` is run once to create `%APPDATA%/dia-probe`, then run again with `index.ts`'s top-level order (`setName`, `settleProfile` with legacy `%APPDATA%/dia-probe` and userData `%APPDATA%/dia/probe`, `setPath`, `requestSingleInstanceLock`). Expect `ProfileMoved`. If it fails on every launch, the design stops and the move mechanism is reconsidered with the user. The rewrite of stored paths after a move is covered by the existing tests of each `PathsMoved` owner and a new test that `recordProfileMove` records once and only once; it is listed under "Not exercised" in the proof record. The user's real dev profile is migrated by their own first launch of the merged build.
- Issue #356's first success criterion (two `pnpm dev` at once) also depends on electron-vite passing the port Vite actually bound in `ELECTRON_RENDERER_URL` after a port fallback; not part of this design, checked by running both.

## Key Data Structures

`PathsMoved` (`src/shared/plugin/paths-moved.ts`) `{ from, to }`. `relocatePath` compares case-insensitively when the folder contains `\` (`paths-moved.ts:10-20`).

## Internal Decomposition

- **`profileOf`** — the layout table.
- **`isLinkedWorktree`** — the `.git` check.
- **`settleProfile`** — the one-time rename, its fallback, and the move it implies.
- **`recordProfileMove`** (Host) — the once-only record in `host.db`.

## verify-in-app changes

`.claude/skills/verify-in-app` is a symlink to `.agents/skills/verify-in-app`; the one `SKILL.md` is edited.

- `ROOT=$(cygpath -m ~/dia-verify/$(basename "$(git rev-parse --show-toplevel)"))`, so runs in two worktrees use two directories.
- The port is chosen once and stored, because shell state does not persist between tool calls: `node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})" > "$ROOT/port"`, and every later command starts with `PORT=$(cat "$ROOT/port")`. `$ROOT/port` joins the Verify-directory table. Every `--port 9333` and `--remote-debugging-port=9333` uses `$PORT`. The port is free when chosen, not reserved; if the app fails to bind it, choose another and relaunch.
- The dev build launches with `--user-data-dir="$ROOT/profile"`, like the packaged build. Removed: the `profile-backup` and `worktrees-before.txt` rows, start step 1, dev steps 1 and 5 and the dev completion criterion; the Choose-build table's dev profile becomes "a scratch profile from `--user-data-dir`"; the proof record's profile field becomes `scratch`.
- The gotcha "Only a packaged build honours `--user-data-dir`" becomes "Overriding `APPDATA` does not isolate a build; pass `--user-data-dir`." The packaged-build note "`$ROOT/profile/worktrees`" becomes `$ROOT/profile/plugins/dia-worktrees/trees`.
- Every `~/dia-verify` (intro, Verify-directory, Clean up block and its completion criterion) becomes `~/dia-verify/<worktree>`. Clean up deletes `$ROOT`, `~/.claude/projects/"$KEY"-fixture` and `~/.claude/projects/"$KEY"-profile-*`, where `KEY` is the key of `$ROOT`. A key that only begins with `$KEY` (another worktree whose name extends this one) is never matched.
- The "run one verification at a time on a machine" sentence is removed.

## Documents

- New ADR `docs/adr/0098-one-appdata-folder-for-every-build.md`. It supersedes the `userData` part of ADR-0044's Identity row and states the `dia-tools` consequence. ADR-0044 gets a line pointing to it; `docs/adr/README.md` gets the new row.
- Updated to the new paths: `docs/reasoning/2026-07-20-dev-prod-coexistence-userdata-isolation.md` and its `docs/REASONING.md` row; the 2026-10-23 `docs/REASONING.md` row and `docs/reasoning/2026-10-23-host-process-phase-1-findings.md` ("a dev run reads the real `%APPDATA%\dia-dev` profile"); `docs/adr/0078-plugin-data-migrations-and-paths-moved.md:31`; `docs/reasoning/2026-10-31-electron-builder-identity-from-package-name.md:28`.

## Rejected Alternatives

**Rely on Chromium's handling of `--user-data-dir`** — undocumented by Electron.

**Move the folder in the Host** — main has already pointed `userData`, Chromium's profile and the single-instance lock at a folder before the Host starts. The rename must happen before `setPath`.

**Migrate worktree profiles** — every dev worktree used `%APPDATA%/dia-dev` before; that data moves to the main checkout's profile. A worktree's profile starts empty.

## Refinement Record

**Round 1 — applied**
- Correctness — the rename failed with ENOENT when `%APPDATA%/dia` is absent; `settleProfile` now creates `dirname(userData)`.
- Correctness — two simultaneous first launches split the profile; a failed rename now re-checks the earlier folder.
- Correctness — Chromium may hold the earlier folder open at top level; added to "Unverified, checked in Verify" with a stop condition.
- Correctness / project rules — `isLinkedWorktree` was unspecified; added to the Interface with its missing-`.git` case.
- Project rules / Define Errors Out of Existence — the result variants had no `_tag`, and `move` could disagree with the outcome; now four `TaggedStruct`s, each carrying `userData`, with `profileMoveOf` deriving the move.
- Correctness — the `move` rule contradicted itself; now stated once, with the both-folders-exist case.
- Correctness — `dia-tools` handed-out commands hold the old path; stated as a known consequence.
- Correctness — verify-in-app cleanup could delete another worktree's project folders; it now deletes `-fixture` and `-profile-*` keys only.
- Project rules — documents naming the old folders added (ADR-0078, two reasoning entries).
- Correctness — `--user-data-dir` is now passed through `path.resolve`.
- Correctness — packaged builds with other names now have a row.
- Project rules — deferred logging explained; `HostInit` JSDoc text and the no-`PROTOCOL_VERSION` note added.

**Round 1 — rejected**
- Information Hiding — "main duplicates the dia-worktrees fsmonitor knowledge; take a `releaseFolder` callback defined in the plugin". Rejected: the plugin helper is an Effect over the `dia-git` plugin's `makeGit`, and the step must run synchronously before `setPath`; a callback would still be written in `src/main`. The duplication is stated in the rationale.
- Correctness — "`.claude/skills/verify-in-app` may be a separate copy". Rejected: `ls -la .claude/skills` shows `verify-in-app -> ../../.agents/skills/verify-in-app/`.
- Correctness — "put worktree profiles in a sibling `dev-profiles/<name>-<hash>`". Rejected: the user chose `%APPDATA%/dia/dev/profiles/<name>`; every dia worktree is a sibling under `F:/Dev/.worktrees/dia/`, so basenames do not collide.

**Round 2 — applied**
- Correctness — a worktree dev build that starts first creates `dia/dev`, which blocked the main checkout's move. The user kept the nested layout and chose the swap; `settleProfile` now treats a `dia/dev` holding only `profiles` as not occupied and swaps.
- Correctness — `1_profile_location` must be recorded before plugin `1_dia_prefix` migrations; the order is now stated with `host-main.ts:241,258`, and a `PathMovesError` now stops the Host start instead of being swallowed.
- Correctness — the lock check could not run under `--user-data-dir`; it now runs against the real `%APPDATA%` with the dev build and a backup.
- Correctness — `$PORT` does not survive between tool calls; it is stored in `$ROOT/port`.
- Project rules — the SKILL.md edit list now names every stale passage.
- Define Errors Out of Existence — `ProfileLegacyIgnored.legacy` and `ProfileMoveFailed.to` duplicated other fields; removed.
- Correctness — mkdir failure, existence-check errors and the repeated warning are now specified.
- Correctness — the `plugins/worktrees` note now depends on the stated order.
- Scope — the Vite port item is marked as an issue criterion outside this design.

**Round 2 — rejected**
- Project rules — "`docs/adr/0075-…:42` and `docs/designs/dia-tools.md:31` may need updating". Rejected: both name variants by app name (`dia`, `dia-dev`, `dia-nightly`), which do not change.

**Round 3 — applied**
- Correctness — two launches could interleave a swap (settle runs before the single-instance lock), and a worktree build could create `dia/dev/profiles/<x>` mid-swap; every `settleProfile` now holds `%APPDATA%/dia/.profile.lock`, and a worktree build creates its `userData` under it.
- Correctness — repairing an aside folder after a crash between (b) and (c) failed because `userData` was missing; step 1 now creates it.
- Correctness — an existing empty `userData` matched no branch; it now takes the swap with (a) skipped.
- Correctness — the result of a failed (d) and of a failed undo are now stated.
- Verify safety — the lock check no longer moves the user's real dev profile; it uses a probe app.
- Design — `execFileSync` for fsmonitor stop has a 5 s timeout.
- Correctness — what happens when the Host dies on `orDie` is now cited (`host-process.ts:224`, restart).

**Implementation — spec updated**
- `settleProfile` needs the lock path, and only builds under `<appData>/dia` take the lock; `Profile` gained `lock`, decided by `profileOf`, instead of a second parameter.
- `settleProfile` is synchronous before any logger exists, so a left-over aside folder and a failed undo are not logged; the aside folder is repaired on the next launch.

**`/simplify` pass — spec updated**
- Every result variant carries `move` (`ProfileMoveFailed.move` is null), so `profileMoveOf` was removed; main sends `profile.move`.
- `recordProfileMoveLive` was removed; `host-main.ts` wraps `recordProfileMove` in `Layer.effectDiscard` itself.
- A build with an earlier folder skips the lock when neither the earlier folder nor the aside folder exists, so a launch after the move takes no lock.
- The rename is tried first; the git fsmonitor daemons are stopped, and the rename retried once, only when it fails.
- A lock that cannot be created reports its own error, not lock contention.
