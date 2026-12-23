# Worktree lock holders

Status: accepted. PR 2 of the stack on `docs/designs/worktree-leftovers.md` (PR 1, branch `fix/worktree-leftover-files`). Branch `feat/worktree-lock-holders`.

## Scope

When **Delete files** on a `Leftover` worktree fails on Windows, dia shows which processes hold the folder and lets the user end each one, then retries the delete.

- `plugins/dia-worktrees/lock-holders.ps1` (new): one Windows PowerShell 5.1 script with two commands, `find` and `end`, built on `Add-Type` C#.
- `plugins/dia-worktrees/lock-holders.ts` (new, host): `makeLockHolderLookup`, which runs the script and decodes its output.
- `plugins/dia-worktrees/calls.ts`: `HoldKind`, `LockHolder`, `LockHolders` (the find result) schemas; `FindLockHolders` and `EndLockHolder` RPCs; `LeftoverDeletionRefused` split out of `LeftoverNotDeleted`; `LockLookupFailed`, `LockHolderNotEnded` errors.
- `plugins/dia-worktrees/git-ops.ts`: `deleteWorktreeDirectory` fails with `LeftoverDeletionRefused` for the three guard refusals (`requireInsideRoot`; git lists the folder; git's listing is unknown) and keeps `LeftoverNotDeleted` for a delete the file system rejected. `RemoveDirectory`'s error widens to `LeftoverNotDeleted | LeftoverDeletionRefused`.
- `plugins/dia-worktrees/ledger.ts`: `deleteLeftover` writes the reason for both errors, and its error type and the `DeleteLeftover` JSDoc in `calls.ts` widen to include `LeftoverDeletionRefused`; new `requireLeftover(path): Effect<void, LedgerStateChanged>`.
- `plugins/dia-worktrees/host.ts`: serves the two RPCs.
- `plugins/dia-worktrees/lock-holders-list.tsx` (the lookup and list, also shown by the archive failure dialog of `docs/designs/archive-failure-dialog.md`), `lock-holders-popover.tsx` (renderer) and `settings-page.tsx`: a visible **Delete files** button on each `Files left` row, and the popover it opens when `DeleteLeftover` fails with `LeftoverNotDeleted` on Windows.
- `src/renderer/src/components/card.tsx` and `bullet.tsx` (from the `draekien/design-system` registry, exported through `src/renderer/src/plugin-api.ts`, with their tokens added to `index.css`); `components/ui/popover.tsx`: `PopoverContent` accepts `anchor`.
- Tests: `lock-holders.test.ts`, `lock-holders-popover.test.tsx`, `settings-page.test.tsx`, `git-ops.test.ts`, `ledger.test.ts`.
- Docs: `.impeccable/design-full.md` (the popover, and the Destructive button rule); `docs/designs/worktree-leftovers.md` criterion 5 points to this spec's criterion 16, and its UI section points here for the "Delete files" button; `docs/reasoning/2026-12-12-restart-manager-misses-current-directory.md` and its index line, which records the probe's access mask, offsets and results; `.probe/` is deleted before the PR.

Out of scope: lock lookup on macOS and Linux (they keep the PR 1 error toast); processes dia cannot open (elevated, other users) beyond saying they may exist; 32-bit processes' current directory; `dia-terminals` ending a run's terminals on archive (follow-up issue); `DiaRpcs` and `PROTOCOL_VERSION` (plugin RPCs only).

## Success criteria

Numbered after PR 1's criteria 1–11.

12. When Delete files fails on Windows because the file system rejected the delete, a popover opened from the row's **Delete files** button in Settings › Worktrees lists each process that holds a file in the folder or has the folder as its current directory: name, PID, and what it holds.
13. **End** on a holder turns into **Confirm** in place, whose accessible name names the process and PID; on Confirm dia ends it and reloads the list. When no holder is left, dia retries Delete files; success closes the popover and the row becomes `Removed`.
14. A holder that is one of dia's app processes (dia's main process, or a direct child of it running the same executable as the main process: renderer, GPU, Host) is listed with no End action.
15. `EndLockHolder` ends only a process that the latest lookup of that row's folder reported, identified by PID and start time, and that is not one of dia's app processes. When that process has already exited, `EndLockHolder` succeeds without ending anything.
16. Supersedes PR 1 criterion 5: a delete refused by a guard (a drive root, the source repository or a folder containing it, still listed by git, git's listing unknown) fails with `LeftoverDeletionRefused`, shows the PR 1 error toast, and does not open the popover.

## User journey

1. **Settings › Worktrees, `Files left` row.** The user picks the row's **Delete files** button.
2. **The delete fails.** Instead of the error toast, a popover opens below the button, titled `Programs using dia/clever-lantern`, and shows `Looking for programs using this folder…`, then a list: `node.exe` · `PID 11188` · `Current folder`; `Code.exe` · `PID 4412` · `Has a file open`; `dia.exe` · `PID 9020` · `Part of dia`. Information the user needs: which program to close, so they can close it themselves or end it here.
3. **End.** The user picks **End** beside `node.exe`. The button becomes a destructive **Confirm**, and the holder's `Current folder` line becomes `Ending it loses unsaved work in it.` After 5 seconds, on leaving the button, or on Escape, it goes back to **End**.
4. **Confirm.** dia ends the process and reloads the list. While another holder remains, the user ends that one too. When the list is empty, dia retries Delete files: success closes the popover and the row shows `Removed`; if the folder is still locked, the popover opens again with a new lookup.
5. **Nothing found.** The list is empty: `No program dia can see is using this folder. A program running as administrator may hold it.` with **Look again**.

## Interface

```ts
// calls.ts
/** Why a process counts as a holder: it has a file in the folder open, or the folder is its current directory. */
export const HoldKind = Schema.Literals(['OpenFile', 'CurrentFolder'])

/** A process holding a Leftover worktree's folder. `partOfDia` is true for dia's main process and its direct children running the same executable; those cannot be ended. */
export const LockHolder = Schema.Struct({
  pid: Schema.Int,
  name: Schema.String,
  startedAt: Schema.Number,
  holds: Schema.NonEmptyArray(HoldKind),
  partOfDia: Schema.Boolean
})

/** The holders found, sorted by name. `complete` is false when the lookup did not check every file: it stopped at its time limit, or Restart Manager failed for a batch of files. */
export const LockHolders = Schema.Struct({ holders: Schema.Array(LockHolder), complete: Schema.Boolean })
// export type HoldKind / LockHolder / LockHolders = typeof <schema>.Type beside each schema

/** The lookup could not run: not Windows, PowerShell missing or blocked, or the script failed. */
export class LockLookupFailed extends Schema.TaggedError<LockLookupFailed>()('LockLookupFailed', { reason: Schema.String }) {}

/** dia did not end the process. `NotEndable`: the latest lookup did not report it, or it is part of dia. `WindowsRefused` and `LookupFailed` carry the cause in `detail`. */
export class LockHolderNotEnded extends Schema.TaggedError<LockHolderNotEnded>()('LockHolderNotEnded', {
  pid: Schema.Int,
  reason: Schema.Literals(['NotEndable', 'WindowsRefused', 'LookupFailed']),
  detail: Schema.optional(Schema.String)
}) {}

/** dia refused to delete a Leftover folder before trying: it is a drive root, is the source repository or contains it, or git still lists it or could not say. */
export class LeftoverDeletionRefused extends Schema.TaggedError<LeftoverDeletionRefused>()('LeftoverDeletionRefused', { path: Schema.String, reason: Schema.String }) {}

/** The processes holding a Leftover worktree's folder. Fails with LedgerStateChanged unless the row is Leftover. */
export const FindLockHolders = Rpc.make('FindLockHolders', {
  payload: { path: Schema.String },
  success: LockHolders,
  error: Schema.Union([LedgerStateChanged, LockLookupFailed])
})

/** Ends one holder of a Leftover worktree's folder, identified by PID and start time. Fails with LedgerStateChanged unless the row is Leftover. */
export const EndLockHolder = Rpc.make('EndLockHolder', {
  payload: { path: Schema.String, pid: Schema.Int, startedAt: Schema.Number },
  error: Schema.Union([LedgerStateChanged, LockHolderNotEnded])
})
// DeleteLeftover error becomes Union([LedgerStateChanged, LeftoverDeletionRefused, LeftoverNotDeleted])
```

```ts
// lock-holders.ts (host)
/** Finds and ends the processes holding a folder. Built by {@link makeLockHolderLookup}. */
export interface LockHolderLookup {
  /** The processes holding `directory`. Also records the result for `end`; call it before `end`. Fails with LockLookupFailed when the lookup cannot run. */
  readonly find: (directory: string) => Effect.Effect<LockHolders, LockLookupFailed>
  /** Ends `pid` if the latest `find(directory)` reported it with `startedAt` and not part of dia. Succeeds without ending anything when that process has exited. */
  readonly end: (directory: string, pid: number, startedAt: number) => Effect.Effect<void, LockHolderNotEnded>
}

/** dia's main process, and the 64-bit `powershell.exe` (undefined when the host is not Windows). */
export interface LookupHost { readonly mainPid: number; readonly powershell: string | undefined }

/** Builds {@link LockHolderLookup} for `host`. Call once in the plugin's setup. */
export const makeLockHolderLookup: (host: LookupHost) =>
  Effect.Effect<LockHolderLookup, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>
```

`host.ts` passes `{ mainPid: process.ppid, powershell }`, with `powershell` built from the `SystemRoot` variable read through `Config` (default `C:\Windows`) on Windows and undefined elsewhere. The Host is a `utilityProcess` forked by the main process (`src/main/host-process.ts:106`), so `process.ppid` is expected to be the main PID; this is unverified until the lookup run from the real Host (Verify) lists dia's processes as `Part of dia`.

## The script

**Launch.** The host reads `lock-holders.ps1` from `import.meta.dirname` (precedent `plugins/dia-meta/host.ts:27`; Node reads it inside `app.asar`, PowerShell cannot) and runs `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` (64-bit, which the PEB offsets require) with `-NoProfile -NonInteractive -EncodedCommand <bootstrap>`, where the bootstrap is the fixed command `$p=[Console]::In.ReadLine(); $s=[Console]::In.ReadToEnd(); & ([scriptblock]::Create($s)) $p`. stdin carries two lines: line 1 is the base64 of the UTF-8 JSON input, the rest is the script text, which is ASCII only (a test asserts it). PowerShell decodes stdin with the OEM code page, so only ASCII crosses it. The script begins `param([string]$b64)`, decodes the input with `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))`, and sets `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)` before writing output. The command line stays a constant size (a script sent whole through `-EncodedCommand` fails with `ENAMETOOLONG` above about 12,000 characters), and `-EncodedCommand` is not subject to the script execution policy.

**Output.** The script wraps its body in `try/catch` and always writes one JSON document to stdout: `{ "holders": [...], "complete": true }`, `{ "ended": true }`, `{ "ended": false }` (the process had exited or restarted), `{ "refused": "<Win32 message>" }` (Windows refused to end it), or `{ "error": "<message>" }` (the script failed). PowerShell 5.1 writes stderr as CLIXML under `-EncodedCommand`, so stderr is only logged. `lock-holders.ts` decodes stdout with a schema. A non-zero exit, empty stdout, a decode failure, an `error` document, or a run over `LOOKUP_TIMEOUT = Duration.seconds(30)` fails `find` with `LockLookupFailed` (reason: the `error` field, or `The lookup did not finish within ${Duration.format(LOOKUP_TIMEOUT)}`) and `end` with `LockHolderNotEnded{ reason: 'LookupFailed', detail }`. On a non-Windows host both fail the same way with `Lock lookup is only available on Windows` without spawning anything.

**`find`** input `{ "command": "find", "directory": "C:\\...\\trees\\clever-lantern", "mainPid": 9020 }`:

1. Walks `directory` depth-first with `DirectoryInfo.EnumerateFileSystemInfos`, collecting files and descending into directories, except a directory with the `ReparsePoint` attribute (a junction or symlink, which pnpm's `node_modules` uses, points outside the folder). A directory it cannot read sets `"complete": false`. It uses `\\?\`-prefixed paths so paths over 260 characters work. There is no count cap: a failed recursive delete stops at the first locked entry, so the files left are not only the held ones. The walk also stops at 25 s after the script started and sets `"complete": false`; steps 3 and 4 still run.
2. Registers only file paths with Restart Manager (a directory path makes `RmGetList` return `ERROR_ACCESS_DENIED`), in batches of 256, one session per batch (`RmStartSession`, `RmRegisterResources`, `RmGetList` with the `ERROR_MORE_DATA` retry, `RmEndSession` in `finally`). Each reported process gets `OpenFile`. A batch whose `RmRegisterResources` or `RmGetList` returns any other non-zero code sets `"complete": false`. At 25 s after the script started, it stops registering and sets `"complete": false`. The probe measured 30–43 ms per batch, so 25 s covers about 150,000 files.
3. For every process, opens it with `PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ` (`0x1000 | 0x0010`, the access the probe measured), skips the current-directory read (not the process) when the open fails or the process is WOW64, and otherwise reads the current directory (`NtQueryInformationProcess(ProcessBasicInformation)` → PEB + 0x20 → process parameters + 0x38, x64 offsets). A current directory equal to or under `directory` (case-insensitive, trailing separator normalised, and both expanded with `GetLongPathNameW` when they contain `~`, because an 8.3 short name such as `RUNNER~1` and its long name do not compare equal) gets `CurrentFolder`.
4. For each process found by either method (a process Restart Manager reports is listed whatever step 3 could read), reads parent PID, image path (`QueryFullProcessImageName`) and creation time (`GetProcessTimes`, converted to Unix ms), merges a process found by both methods into one entry, and sets `partOfDia` = `pid == mainPid` or (`parentPid == mainPid` and its image path equals the main process's image path, both from `QueryFullProcessImageName`, case-insensitive). Comparing with `process.execPath` instead fails when that path goes through a link: `QueryFullProcessImageName` returns the resolved path.

**`end`** in `lock-holders.ts`: the lookup keeps the latest `find` result per directory in memory. `end` fails with `NotEndable` unless that result has an entry with the same `pid` and `startedAt` and `partOfDia` false. It then runs the script's `end` command with `{ "command": "end", "pid", "startedAt" }`. The script opens the process with `PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE` (`SYNCHRONIZE` is required by `WaitForSingleObject`). If the open fails with `ERROR_INVALID_PARAMETER` (87, no such process) or the creation time differs from `startedAt`, it returns `{ "ended": false }` and `end` succeeds without ending anything. Otherwise it calls `TerminateProcess` on that handle, then `WaitForSingleObject(handle, 5000)`, because `TerminateProcess` returns before the process has closed its handles; a wait timeout gives `WindowsRefused` with detail `The process did not exit`. After a `TerminateProcess` failure, if `GetExitCodeProcess` is not `STILL_ACTIVE`, the process had already exited and the script returns `{ "ended": false }`. Any other `OpenProcess` or `TerminateProcess` failure returns `{ "refused": "<Win32 message>" }`, which `end` reports as `WindowsRefused` with that message in `detail`. `find` replaces the stored result for `directory` only when it succeeds, and removes it when it fails or times out. The store lives in the `makeLockHolderLookup` instance and is lost on plugin reload, after which `end` fails with `NotEndable` and the popover reloads the list. `end` does not re-scan the folder: Restart Manager reports holders per batch of 256 files, not per file, so re-checking that one process still holds the folder costs a full scan (2.4–3.4 s for 20,100 files in the probe).

**Logging.** `find` logs the directory, holder count and `complete` (`Effect.logInfo`) and a failed run's reason (`Effect.logWarning`). `end` logs the PID, the outcome, and stderr of any failed run.

## Host routing

| RPC | Row state | Result |
| --- | --- | --- |
| `FindLockHolders` | `Leftover` | `ledger.requireLeftover(path)`, then `lookup.find(path)` |
| `FindLockHolders` | other or absent | `LedgerStateChanged` |
| `EndLockHolder` | `Leftover` | `ledger.requireLeftover(path)`, then `lookup.end(path, pid, startedAt)` |
| `EndLockHolder` | other or absent | `LedgerStateChanged` |

Ledger rows are keyed by path (`ledger.ts:228`), and dia writes only the paths of worktrees it created, so the payload path reaches the script only when it names a `Leftover` row.

## The popover

`settings-page.tsx`: each `Files left` row shows an outline `sm` **Delete files** button in its `ListRowAction` (`Deleting…` while pending); the row's ⋯ menu keeps only **Keep** and **Remove**. When `DeleteLeftover` fails with `LeftoverNotDeleted` and `isWindows` (`/^win/i.test(navigator.platform)`, exported from the popover's module the way `plugins/dia-chat/pane.tsx:379` tests `/mac/i` against `navigator.platform`), the page opens the popover anchored to that button instead of the toast. Every other failure keeps its PR 1 toast.

`LockHoldersPopover({ ctx, entry, anchor, deleting, onDeleteAgain, onClose })`: a `Popover` aligned to the end of `anchor`, holding a design-system `Card` (`CardSubject` with `CardName` `Programs using <branch in mono>` and `CardDescription` `dia could not delete the folder while these run.`). It is a popover, not a dialog: Settings is already a dialog, and a dialog over it with an alert dialog over that stacks three overlays (removed after review of the first build). The settings page remounts it for each failed delete, so each opening runs a new lookup. It reads `FindLockHolders` through an atom, and **Look again** refreshes that atom:

- Loading: `Looking for programs using this folder…` over two `Skeleton` rows.
- Found: a list labelled `Programs using this folder`. Each holder is a `CardFacts` row: the name in mono, `PID 11188`, and its holds joined (`Current folder`, `Has a file open`); beside it an outline `sm` **End**, or muted text `Part of dia` for `partOfDia`.
- `complete: false`: the `CardFooter` reads `Some programs may be missing from this list.`
- Empty: `No program dia can see is using this folder. A program running as administrator may hold it.` and an outline **Look again**.
- `LockLookupFailed`: `Could not look up programs: <reason in mono>` in Error Red, and **Look again**.
- **End** confirms in place: the same button becomes destructive **Confirm**, with the accessible name `End <name> (PID <pid>)`, and the holder's holds line becomes `Ending it loses unsaved work in it.` (for `explorer.exe`: `Ending it closes the taskbar and every File Explorer window. Windows starts it again.`). It disarms after `CONFIRM_TIMEOUT` (5 seconds), when the button loses focus, or on Escape; Escape while nothing is armed closes the popover. While a process is ending, its button shows `Ending…` and every End button is disabled.
- After `EndLockHolder` succeeds the list reloads. When the reloaded list has no holder, the popover calls `onDeleteAgain` once; the settings page runs the row's own Delete files action, and passes its pending state as `deleting`, during which the popover shows `Deleting the files…`. The row's action owns every outcome: success makes the row `Removed`, which closes the popover; `LeftoverNotDeleted` remounts the popover for a new lookup; any other failure closes the popover and shows the row's toast. `LockHolderNotEnded` shows under the holder in Error Red and reloads the list: `NotEndable` → `This list is out of date.`; `WindowsRefused` → `Windows refused: <detail>`; `LookupFailed` → `Could not end the program: <detail>`.
- `LedgerStateChanged` from `FindLockHolders` or `EndLockHolder`, or the row leaving `Leftover`, closes the popover; the row already shows the new state.

## Tests

- `lock-holders.test.ts`: the decode, timeout and failure paths against a fake `ChildProcessSpawner` (no Claude, no PowerShell); `end` refuses a PID the latest `find` did not report and one marked `partOfDia`; the bootstrap stays under 30,000 characters and the script is ASCII only; a real-process case in a temp folder whose name contains `é日本`, under `it.skipIf(process.platform !== 'win32')` that starts a child Node with its current directory in a temp folder and another holding a file open, then asserts `find` lists both with the right `holds` and `end` ends one.
- `git-ops.test.ts`: each guard refusal fails with `LeftoverDeletionRefused`.
- `lock-holders-popover.test.tsx`: list, `Part of dia` has no End, empty, failed and **Look again**, `complete: false`, closes when the lookup reports the row gone, End becomes Confirm in place (no alert dialog), Confirm → `EndLockHolder` then `onDeleteAgain` once no holder is left, no `onDeleteAgain` while another holder remains, `Deleting the files…` while `deleting`, disarm on timeout, on blur and on Escape (a second Escape closes), the `explorer.exe` warning, `WindowsRefused`.
- `settings-page.test.tsx`: only a `Files left` row shows **Delete files**; `LeftoverNotDeleted` on Windows opens the popover, outside the row; `LeftoverDeletionRefused` shows the toast and no popover.

## Decisions

**Both lookup methods.** The probe (2026-12-12) found Restart Manager reports a process with a file open or an image file in the folder, returns `ERROR_ACCESS_DENIED` (5) for a directory path, and returns nothing for a process whose current directory is the folder, which is the case PR 1 reproduced. The current-directory read found that process in 55 ms over 252 processes, 125 of them readable. The user chose both methods.

**dia's app processes only.** The user chose to protect only dia's main process and its direct children running the same executable. Shells, `claude.exe` and MCP servers dia started can be ended, because `dia-terminals` ends a run's terminals only when the plugin unloads (`plugins/dia-terminals/pty-terminals.ts:78-88`).

**`end` ends only what a lookup reported.** The renderer's PID is a request, not an authority. The host checks it against its latest lookup, and the script checks the start time on the handle it terminates, so a PID reused between the list and the click is not ended. A process that exited in that interval counts as success, because the goal (the folder is free of it) is met; this also makes a resent `EndLockHolder` (`CallPlugin` handlers may run more than once, `src/shared/ipc/rpc.ts`) succeed.

**`find` records its result.** The record is what `end` checks against. The alternative, `end` re-scanning the folder, cost 2.4–3.4 s per 20,100 files in the probe.

**`LeftoverDeletionRefused` is split out.** A guard refusal has no lock to look up; the list shows only for a delete the file system rejected.

**Windows PowerShell 5.1 through a stdin bootstrap.** It is present on every supported Windows; `pwsh` is not. A native module was rejected for its packaging cost (see `docs/reasoning/2026-11-13-node-pty-in-the-packaged-host.md`).

## Refinement Record

### Round 1 (sonnet)

| # | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| C1 | cwd read used `PROCESS_QUERY_INFORMATION`; probe used `0x1000\|0x0010` | blocker | Applied (checked `.probe/cwd-probe.ps1`) |
| C2 | Whole script via `-EncodedCommand` hits the command-line limit; `.ps1` is inside `app.asar` | blocker | Applied: stdin bootstrap |
| C3 | stderr is CLIXML under `-EncodedCommand`; "first stderr line" reason is wrong | blocker | Applied: JSON `error` document on stdout |
| C4 | 1000-file cap misses holders; recursion follows junctions; long paths | major | Applied: no cap, skip reparse points, `\\?\` paths, batches, `complete` flag |
| C5 | `process.ppid` unverified; suggested passing main PID in `HostInit` | minor | Applied as "unverified, checked in Verify"; `HostInit` alternative rejected: it changes `src/` and the plugin API for one value |
| C6 / D3 | `end` = find in TS, then terminate in a second launch | minor / strict | Applied: one `end` command checks and terminates on one handle |
| C7 | Effect type names | minor | Applied |
| C8 | Criteria numbering collides with PR 1; PR 1 criterion 5 changes | minor | Applied: 12–16, criterion 16 supersedes 5 |
| P1 | JSDoc missing on exports | major | Applied |
| P2 | No Effect logging specified | major | Applied |
| P3 | `15 s` literal | minor | Applied: `Duration.seconds(15)` |
| P4 | Windows test must skip elsewhere; bootstrap size test | minor | Applied |
| P5 | `.probe/` untracked | minor | Applied: delete; figures go in the reasoning entry |
| D1 | `partOfDia` split between script and TS | strict | Applied: script computes it |
| D2 | Free-text `LockHolderNotEnded` reasons | recommended | Applied: literal reasons plus `detail` |
| D4 | `leftoverInfo` returns more than used | recommended | Applied: `requireLeftover` (ledger is keyed by path, `ledger.ts:228`) |
| D5 | Three different "Try again" | recommended | Applied: **Look again**, **Delete files again** |
| D6 | Non-Windows behaviour unstated | recommended | Applied |

### Round 2 (sonnet; probes run under `.probe/r2/`)

| # | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| B1 | stdin decoded with the OEM code page; non-ASCII paths corrupted | blocker | Applied: base64 UTF-8 input, ASCII script, UTF-8 output, `é日本` test |
| B2 | Directory paths in a Restart Manager batch fail the whole batch | blocker | Applied: register files only; failed batch sets `complete: false` |
| M1 | `end` re-scanning the folder exceeds the timeout on large folders; proposed `heldFile` per holder | major | Applied in part: `end` does not re-scan. `heldFile` rejected: Restart Manager reports holders per batch, not per file, so no single held file is known. The host checks against its latest `find` result instead; criterion 15 reworded |
| M2 | Timeout leaves no time for `Add-Type` | major | Applied: 30 s host limit, script stops at 25 s |
| M3 | Exited or restarted process reported as an error | major / strict | Applied: success without ending; reasons are `NotEndable`, `WindowsRefused`, `LookupFailed` |
| M4 | `end` asks for `PROCESS_VM_READ` it does not need | major | Applied |
| m1 | WOW64 skip wording; 64-bit `powershell.exe` | minor | Applied |
| m2 | `isWindows` precedent tests `/mac/i`; `explorer.exe` warning | minor | Applied |

### Round 3 (sonnet)

| # | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| M1 | Stored `find` result survives a failed `find` | major | Applied: replaced on success, removed on failure |
| M2 | `TerminateProcess` returns before handles close; the retry can race | major | Applied: `WaitForSingleObject` 5 s |
| m1 | Exited process with open handles reported as `WindowsRefused` | minor | Applied: `GetExitCodeProcess` check |
| m2 | `complete` JSDoc narrower than the script | minor | Applied |
| m3 | Walk has no deadline | minor | Applied |
| m4 | Dialog ignores `LedgerStateChanged`, `LeftoverDeletionRefused`, Delete files again outcomes | minor | Applied |
| m5 | Derived types; widened signatures; PR 1 spec edit | minor | Applied |
| m6 | `isMac` citation wrong | minor | Applied |
| m7 | `find` records state silently (CQS) | minor | Applied: JSDoc and a Decision |
| note | Resent `EndLockHolder` | — | Applied as one sentence |

Rounds ended at the budget of 3. No finding was escalated.
