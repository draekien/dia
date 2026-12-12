# Thread scripts

**Scope:** layer. It spans the kernel's tab lifecycle (`src/host/services/pane-workspace.ts`), the agent event and item model (`src/shared/domain/agent-event.ts`, `src/shared/domain/pane-chat.ts`, `plugins/dia-run-events`), `dia-runs`, `dia-agent-adapters` and `dia-claude-code` (turn hold), `dia-chat` (transcript item views), `dia-terminals` (terminal environment) and a new plugin `dia-thread-scripts`.

**Purpose:** run a project's setup scripts when a thread's working directory is created, and its teardown scripts before the thread ends, and show their output in the thread's transcript.

## Success criteria

| # | Criterion | Proof |
| --- | --- | --- |
| 1 | Quitting dia with a worktree thread open leaves its folder, including ignored files such as `node_modules`, on disk; the next start reuses it | test + app |
| 2 | Archiving or deleting (`deleteTab`) a worktree thread runs its teardown scripts, then removes the worktree (or records `NeedsDecision`, as today). If the worktree is not removed, the thread stays and a retry runs teardown again. Project removal runs teardown once before `retire`, reports a worktree failure without retrying, and with `force` runs teardown and leaves the worktree | test + app |
| 3 | A new worktree thread on a project with `Install` (setup, blocking) shows the `Install` batch in the transcript; the queued first message is dispatched exactly once, after `Install` exits 0 | test + app |
| 4 | A `worktreeOnly` script is skipped in a project-checkout thread; a script that is not `worktreeOnly` runs there | test |
| 5a | A blocking setup script that exits non-zero with `onFailure: Stop` marks the scripts after it `Skipped`, shows Retry and Send anyway, keeps the queued first message waiting, and sets the run's summary to `StatusFailed`; Send anyway clears `StatusFailed` and dispatches the queue | test |
| 5b | In that state, with the tab not visible, dia raises an OS notification naming the thread and "Setup failed: Install (exit 1)" | app |
| 6 | The same with `onFailure: Continue` runs the next scripts | test |
| 7 | An async script still running when the thread is archived is stopped before teardown runs | test |
| 8 | A teardown script that runs longer than 2 minutes, including one that ignores SIGTERM, is killed, the worktree is still released, and the batch records `ScriptTimedOut` | test (`TestClock`) |
| 9 | A script's Run button opens a dia-terminals terminal in the thread's folder with `DIA_PROJECT_ROOT`, `DIA_WORKTREE_PATH` (worktree threads only) and `DIA_THREAD_ID` set | test + app |
| 10 | An agent's `set_thread_scripts` call shows the before/after approval dialog; Decline leaves the scripts unchanged | test + app |
| 11 | Unarchiving a worktree thread whose folder was removed recreates the folder and runs its setup scripts once, when the thread next opens; an imported tab with no run row runs none | test |
| 12 | A stored plugin item appears at the same transcript position after quit and restart, and in the archived thread view | test + app |
| 13 | A plugin item with no matching view draws nothing, and does not move a turn's end, turn footers, live-activity block or rewind row; `/clear` removes plugin items with the conversation; a rewind removes plugin items after the rewound message | test |
| 14 | While a hold is open: a steer appends to the queue; Send now dispatches only its message; a resume (`continueTurn`, `resumeParked`) is dispatched first when the hold closes | test |
| 15 | Reloading `dia-thread-scripts` or `dia-runs` during a batch, or quitting during it, leaves the run not paused and not failed, and the batch shows its unfinished scripts `ScriptStopped` with Retry | test |
| 16 | A send to a run that is being ended opens no session | test |

## 1. Worktree lifetime (`dia-runs`, kernel)

A thread's worktree exists from thread creation until the thread is archived or deleted.

- `provision` in `plugins/dia-runs/run-registry.ts` acquires the worktree with no release finalizer: `Effect.acquireRelease(acquire, releaseWorktree(...))` becomes `acquire`, and the `releaseWorktree` helper (`run-registry.ts:255`) is deleted. Closing a run (quit, `dia-runs` reload, session end) leaves the folder.
- `Runs.close` is documented as "Ends run `runId`'s session; its row, status and worktree stay." (`runs-seam.ts:274`).
- The kernel releases a worktree in three places, all through `removeWorktree` (`pane-workspace.ts:550`): `retireTab` (`:773`), `removeProjectItems` (`:596`), and, new, `createTab` when `addTab` fails: the `tapError` at `:730` runs `runs.retire(paneId, 'deleted')` and then `removeWorktree(paneId, config.worktree)` when `config.worktree` is defined.
- `dia-creator` is the only other `Create` caller (`creator-threads.ts:94`); its worktrees now stay until its tab is archived or deleted. Its `reattachUnmerged` (`:118`) and unmerged tracking assumed release at close; check them before landing this part (unverified).

## 2. Plugin transcript items (agent item model, `dia-run-events`, `dia-chat`)

A plugin adds an item to a thread's conversation at the current position. The item is stored with the conversation's other items, so it survives restarts, shows in archived threads, and follows `/clear` and rewind like the messages around it.

### Interface

```ts
// src/shared/domain/agent-event.ts
/** A plugin's item at `position` of an agent's conversation: `plugin`'s view for `kind` draws it. `itemId` is the plugin's own id for the item. The kernel stores the strings and does not read them. */
export const PluginItem = Schema.TaggedStruct('PluginItem', {
  itemId: Schema.NonEmptyString,
  position: Schema.Int,
  plugin: Schema.NonEmptyString,
  kind: Schema.NonEmptyString
})
// AgentItem = Schema.Union([MessageItem, ReasoningItem, ToolCallItem, PluginItem])

/** Adds a {@link PluginItem} after the conversation's last item. `itemId` names the item across restarts; appending the same `itemId` again leaves the item at its first position. Append it with `RunEvents.append`. */
export const PluginItemAdded = Schema.TaggedStruct('PluginItemAdded', {
  itemId: Schema.NonEmptyString,
  plugin: Schema.NonEmptyString,
  kind: Schema.NonEmptyString
})
// AgentEvent gains PluginItemAdded

// plugins/dia-chat/slots.ts
/** Draws one plugin transcript item: `component` receives the item's run and id and loads its content from its plugin. */
export interface TranscriptItemView extends ListEntryFields {
  readonly plugin: string
  readonly kind: string
  readonly component: ComponentType<{ readonly paneId: PaneId; readonly itemId: string }>
}
/** The transcript's plugin item views, declared by the chat plugin. Add one with `addEntry(ctx, TranscriptItemViewsSlot, view)`; the first view by order whose `plugin` and `kind` match an item draws it. */
export const TranscriptItemViewsSlot = ListSlot.make<TranscriptItemView>('chat.transcriptItemViews')
```

- A plugin appends `PluginItemAdded` with `RunEvents.append(runId, [{ event }])`.
- **Store** (`plugins/dia-run-events`):
  - `itemWriteOf` (`store.ts`) maps `PluginItemAdded` to an item write with `kind: 'plugin'`, `keepExisting: true` and payload `{ plugin, kind }`, at the next position. `writeItem` never changes an existing row's position (`store.ts:257-261`), so an item added while another streams leaves the streaming item in place.
  - `ItemKind` (`store.ts:141`) gains `'plugin'`; `itemFromRow` (`store.ts:219-226`) decodes it to `PluginItem`.
  - Migration `3_run_items_plugin_kind` rebuilds `run_items` (copy, drop, rename, recreate `run_items_by_position`) with `'plugin'` in the `CHECK` (`migrations.ts:24`); SQLite cannot alter a `CHECK`. `handover.ts:25` still copies `run_items` from `host.db`. A test migrates an old database and keeps its rows.
  - A rewind deletes plugin rows with the rows after the anchor (`store.ts:286`); `ConversationCleared` deletes them with the rest. A setup batch removed by a rewind keeps its rows in `dia-thread-scripts` until `RunDeleted`; that orphan is accepted.
- **Fold** (`src/shared/domain/pane-chat.ts`): `PaneMessage.role` (`:153-164`) gains `'plugin'`, with optional `plugin` and `kind`; such a message has `id` = `itemId` and empty `parts`. `foldAgentEvent` (`:728`) gains a `PluginItemAdded` case that appends the message; `partOfItem` (`:306-324`) and `paneChatStateFromItems` (`:~335`) handle `PluginItem`. A plugin item added during a turn splits the turn's assistant message at that point, live and after a restart, because a later assistant part does not join a message above a plugin message (`:359, 515` stay as they are). The existing test that `paneChatStateFromItems(items)` equals the fold of the same events (`pane-chat.test.ts:208`) covers `PluginItemAdded`, including between two `MessageUpdated`s of one turn, and a live rewind (`:785-788`) against the store's rewind.
- **Readers that change.** Every reader that would treat a plugin message as a user or assistant message:
  - `plugins/dia-chat/pane.tsx:296-349` `MessageView` draws the matching view and draws nothing without one; `archived-transcript.tsx:36` goes through it;
  - `turn-ends.ts:21-28` skips it;
  - `pane.tsx` (`lastMessage`, which also marks the running turn) and `plugins/dia-chat/turn-progress.ts` use the last message that is not `plugin`; a pane whose only messages are plugin items is not an empty session, because those items are drawn;
  - `plugins/dia-run-messaging/turns.ts` `replyOf` joins the assistant messages of the last reply across plugin items;
  - `parkedMessage`, `resolveParkNotice` and `appendSentMessages` look past trailing plugin messages.
- **Readers checked, no change:** `src/renderer/src/lib/pane-rewind.ts:45-49` (`precedingReply` skips plugin messages; a test pins this), `turn-activity.ts:58-61`, `dia-run-messaging/turns.ts:46-54, 71`, `dia-text-generation/conversation.ts:14`, `run-summary.ts:267`, `dia-cost/usage.ts:35`, `dia-checkpoints/boundaries.ts:37`, `turn-changes.ts`, `auto-title.ts:21`. Notice and error message ids (`${messages.length}:notice`, `pane-chat.ts:436, 800`) shift with plugin messages; that is harmless.
- **Protocol.** `PROTOCOL_VERSION` in `src/shared/ipc/rpc.ts` is bumped once, in the PR that adds `PluginItemAdded`; the turn-hold PR bumps it again for `paused`.

## 3. Run lifecycle hooks and turn hold (`dia-runs`, `dia-agent-adapters`, `dia-claude-code`, kernel)

### Interface (added to `Runs`, `src/host/services/runs-seam.ts`)

```ts
/** The working directory of one run, as lifecycle hooks receive it. */
export interface RunDirectory {
  readonly runId: string
  /** `RunSpec.sourceCwd`: the project's directory. */
  readonly projectDirectory: string
  /** Where the run works: the worktree path, or `projectDirectory`. */
  readonly directory: string
  readonly worktree: Option.Option<WorktreeInfo>
}

/** Work a plugin does while a run is open for a tab, when its working directory is created, and before the run's thread ends. Shaped for any plugin that prepares or cleans up a thread's directory. */
export interface RunLifecycleHook {
  /**
   * For a run opened for a tab: called each time `open` makes the run live, before
   * `directoryCreated` and before `open` returns, and, when the hook is added, once for each run
   * made live that way that is still live. The provided Scope is the run's and closes when the run
   * closes. Add finalizers and return; fork longer work. Must not call `open`, `close`, `end`,
   * `retire` or `addLifecycleHook`. A hook that dies is logged and does not fail `open` or
   * `addLifecycleHook` (ADR-0105).
   */
  readonly opened: (directory: RunDirectory) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Called once per working directory dia creates for a run opened with `open`, after the run's
   * entry is registered and before an interrupted turn is continued. The provided Scope is the
   * run's and closes when the run closes. Any `holdRun` the hook needs must be acquired before it
   * returns; fork longer work. Runs after every hook's `opened` for the same open. A hook that
   * dies is logged and does not fail `open`.
   */
  readonly directoryCreated: (directory: RunDirectory) => Effect.Effect<void, never, Scope.Scope>
  /** Called by `end` after the run is closed and before its working directory is released. */
  readonly ending: (directory: RunDirectory) => Effect.Effect<void>
}

/** Options of {@link Runs.holdRun}. */
export interface RunHoldOptions {
  /** Shows the run as failed with this message while the hold is open. */
  readonly failure?: string
}

/** Adds `hook` until the returned scope closes. Calls the hook's `opened` for each run a tab `open` made live that is still live, under the open lock, before returning. */
readonly addLifecycleHook: (hook: RunLifecycleHook) => Effect.Effect<void, never, Scope.Scope>
/** Records that run `runId`'s working directory was created outside `open` (an unarchive that recreated its worktree), so its next `open` calls `directoryCreated`. Does nothing for a run with no row. */
readonly markDirectoryCreated: (runId: string) => Effect.Effect<void>
/** Closes run `runId`, then runs every hook's `ending` in the order the hooks were added. Until `retire` returns, `open` and every call that would reopen the run refuse it. Does nothing for a run with no row; calling it again runs no hook twice. Call it before releasing the run's worktree when its thread is archived or deleted. */
readonly end: (runId: string) => Effect.Effect<void>
/** Run `runId` starts no turn from its message queue while the returned scope is open; Send now still sends its message. With `failure`, the run also shows as failed. Holds nest; the queue is dispatched when the last closes. Does nothing for a run that is not live. */
readonly holdRun: (runId: string, options?: RunHoldOptions) => Effect.Effect<void, never, Scope.Scope>
```

- **When `directoryCreated` fires.** In `open` with `hasTab` true, when one of these holds: the request is `Create`; the request is `Reattach` and `fs.exists(info.path)` (the registry's new `pathExists` dependency) was false before `reattachWorktree` ran; no row existed before this `open` (read before `rows.upsert`) and `spec.resume` is none; or the row's `directory_created` flag is set. The flag is cleared after the hooks return, when at least one hook ran. `Runs.start` (routines, delegated runs) never fires hooks. The `GitOps` seam does not change.
- **When `opened` fires.** In `open` with `hasTab` true, each time `open` creates the run's live entry: the first open, a reopen after `close`, and `ensureLive` reopening a run whose row has a tab. `opened` runs for every hook before `directoryCreated` runs for any. An `open` of a run that is already live calls no hook. `addLifecycleHook` calls the new hook's `opened` for each live run whose live entry a tab `open` created. `Runs.start` never fires `opened`.
- **Row flag.** A `dia-runs` migration adds `directory_created INTEGER NOT NULL DEFAULT 0` to `runs`. `markDirectoryCreated` sets it on an existing row, including an `archived` one.
- **Unarchive.** `restoreDirectory` (`pane-workspace.ts:~825`) checks `fs.exists(worktree.path)` before `reattachWorktree`; when the folder was absent, it calls `runs.markDirectoryCreated(paneId)` after the reattach succeeds.
- **First-message race.** None: `createTab` sends the first message only after `open` returns (`pane-workspace.ts:732-735`), and a hook acquires its `holdRun` before returning.
- **`end`.** Scoped. Adds `runId` to an `ending` set before closing the run under `openLock`, then runs `ending` hooks outside the lock; closing the caller's scope removes it from the set. The kernel closes that scope after `retire`, or after a failed worktree removal, so a retry runs teardown again. `open` fails with `RunEndingError` for a run in the set; `createTab` and Creator, which open a new run id, treat it as a defect. `ensureLive` returns `Option.none` with a warning log and no `Errored` signal on `RunEndingError`, so a send during teardown adds no error to the transcript. `withLive` drops the command for a run in the set, after the `entriesRef` fast path. For a run that is not live, `end` builds the `RunDirectory` from the stored row. The kernel's `retireTab` keeps `sessionStartLock.withPermits(1)(runs.close(paneId))` and then calls `runs.end(paneId)` outside the lock, when the tab is not archived. `removeProjectItems` calls `runs.end(paneId)` before `runs.retire(paneId, 'deleted')` for a tab that is not archived. An archived thread already ran its teardown, so a later delete does not call `end`.
- **Turn hold.** `AgentSession` (`plugins/dia-agent-adapters/backend.ts`) gains `holdTurns: Effect.Effect<void, never, Scope.Scope>`, implemented by `unavailableSession` (`backend.ts:233-249`, no-op) and by `dia-claude-code/session.ts`. The session keeps the hold count outside `QueueState`, so `sessionEnded` resetting the queue (`message-queue.ts:~245`) does not lose it. `message-queue.ts` gains `paused: boolean` on both `QueueState` variants and a `released` transition:
  - while paused, `send` in either mode appends and reports the queue held; `turnEnded` dispatches nothing; `resume` puts its message at the front of the queue; `sendNow` dispatches only its message. A paused `QueueIdle` keeps `held` true while its queue is non-empty, which keeps the invariant at `message-queue.ts:7`;
  - `stopRequested` (`:147`) and `rewound` (`:231`) keep `paused` as it is;
  - `released` on `QueueIdle` with a non-empty queue dispatches the whole queue as one turn and reports it empty; on `QueueRunning` it clears `paused`, and `turnEnded` runs the queue. The session's `holdTurns` finalizer applies `released` with `Ref.modify` and runs the resulting actions through `performActions` (`session.ts:957-976`).
  - The queued-messages UI (`queued-messages.tsx:82`) shows "send when setup finishes" instead of "send with your next message" while the queue is paused: `PaneMessageQueueChanged` gains `paused: boolean`, `PaneChatState` gains `queuePaused`, folded from it (`pane-chat.ts:949`).
- **Failure.** A hold with `failure` calls `markErrored({ message })` on open and, on close, `LiveRunHandle.clearErrored(message)`, new, which applies `Idle` only when the current attention is the `Errored` with that `message` (`Errored -> Idle` is valid, `attention.ts:254`). When the run is already failed or parked the failure is not shown, with a log. The run summary shows `StatusFailed` (`run-summary.ts:216`). `foldAttention` (`pane-chat.ts:~860`) also appends an `error` message to the transcript; it stays after the hold closes, as for other errors.
- **Seam guards.** `RUNS_FUNCTIONS` (`runs-seam.ts:310-330`) lists `addLifecycleHook`, `markDirectoryCreated`, `end` and `holdRun`. `PLUGIN_API_VERSION` (`src/shared/plugin/manifest.ts:24`) is bumped for the `Runs`, `AgentSession` and `Terminals` changes, and every `plugin.json` `api` field follows.

## 4. `dia-thread-scripts`

### Key data structures (`plugins/dia-thread-scripts/calls.ts`, exported)

Every export below has a JSDoc stating what it is and when to use it.

```ts
export const ScriptId = Uuid.pipe(Schema.brand('ScriptId'))
export const BlockingSetup = Schema.TaggedStruct('BlockingSetup', { onFailure: Schema.Literals(['Stop', 'Continue']) })
export const AsyncSetup = Schema.TaggedStruct('AsyncSetup', {})
export const Teardown = Schema.TaggedStruct('Teardown', {})
export const ManualOnly = Schema.TaggedStruct('ManualOnly', {})
export const ScriptTrigger = Schema.Union([BlockingSetup, AsyncSetup, Teardown, ManualOnly])

export const ThreadScript = Schema.Struct({
  id: ScriptId,
  name: Schema.Trim.check(Schema.isNonEmpty()),
  command: Schema.Trim.check(Schema.isNonEmpty()),
  worktreeOnly: Schema.Boolean,
  trigger: ScriptTrigger
})
export const ProjectScripts = Schema.Array(ThreadScript)            // a project's scripts in run order
export const ThreadScriptsSettings = Schema.Struct({ projects: Schema.Record(ProjectId, ProjectScripts) })

export const ScriptWaiting = Schema.TaggedStruct('ScriptWaiting', {})
export const ScriptRunning = Schema.TaggedStruct('ScriptRunning', {})
export const ScriptSucceeded = Schema.TaggedStruct('ScriptSucceeded', {})
export const ScriptFailed = Schema.TaggedStruct('ScriptFailed', { exitCode: Schema.Int })
export const ScriptTimedOut = Schema.TaggedStruct('ScriptTimedOut', {})
export const ScriptSkipped = Schema.TaggedStruct('ScriptSkipped', {})
export const ScriptStopped = Schema.TaggedStruct('ScriptStopped', {})
export const ScriptRunState = Schema.Union([ScriptWaiting, ScriptRunning, ScriptSucceeded, ScriptFailed, ScriptTimedOut, ScriptSkipped, ScriptStopped])

export const ScriptRun = Schema.Struct({            // one script of a batch, as it ran
  scriptId: ScriptId,
  name: Schema.String,
  command: Schema.String,
  state: ScriptRunState,
  durationMs: Schema.optional(Schema.Finite)
})
export const ScriptBatch = Schema.Struct({          // one transcript item: the scripts one trigger ran, in order; stored
  batchId: Schema.String,
  runId: Schema.String,
  phase: Schema.Literals(['Setup', 'Teardown']),
  scripts: Schema.NonEmptyArray(ScriptRun)
})
export const NotHolding = Schema.TaggedStruct('NotHolding', {})
export const HoldingForSetup = Schema.TaggedStruct('HoldingForSetup', {})
export const HoldingAfterFailure = Schema.TaggedStruct('HoldingAfterFailure', { scriptName: Schema.String })
export const BatchHold = Schema.Union([NotHolding, HoldingForSetup, HoldingAfterFailure])
export const ScriptBatchView = Schema.Struct({      // what FollowScriptBatch streams
  batch: ScriptBatch,
  output: Schema.Record(Schema.String, Schema.String),   // scriptId -> last 256 KiB of output
  canRetry: Schema.Boolean,
  hold: BatchHold
})
```

`trigger` makes the meaningless combinations unrepresentable: `onFailure` exists only on a blocking setup script, and a script runs automatically at no more than one point. Every script, whatever its trigger, has a Run button. `canRetry` and `hold` are computed from the live run and the plugin's open holds, and are never stored.

### RPCs (`calls.ts`)

| RPC | Payload | Result |
| --- | --- | --- |
| `FollowProjectScripts` | `{ projectId }` | stream of `ProjectScripts` |
| `MoveScript` | `{ projectId, scriptId, by: MoveDirection }` (`-1` or `1`) | void: moves the saved script one place; does nothing when the move would leave the list, and logs a warning when the script is not saved |
| `RemoveScript` | `{ projectId, scriptId }` | void: removes the saved script; logs a warning when it is not saved |
| `SaveScript` | `{ projectId, script }` | void: replaces the saved script with `script.id`, or appends `script` when none has that id |
| `FollowScriptBatch` | `{ batchId }` | stream of `ScriptBatchView` |
| `RetrySetup` | `{ batchId }` | void: allowed on a `Setup` batch of a live run with a `ScriptFailed`, `ScriptStopped` or `ScriptSkipped` script; reruns from the first such script in a new batch, opening the new batch's hold before closing the old one. Otherwise logs a warning and does nothing |
| `SendAnyway` | `{ batchId }` | void: closes the batch's hold; on a batch that is not holding it logs a warning and does nothing |
| `StopScript` | `{ batchId, scriptId }` | void: kills a running script as a timeout would, recording `ScriptStopped` |
| `RunScriptInTerminal` | `{ runId, scriptId }` | fails with `TerminalOpenError`; the Run button is disabled for an archived thread |

### Behaviour

- **Project lookup.** Reads the current `Workspace` from `ctx.workspace` and matches the project whose `directoryKey` equals the directory key of `projectDirectory` (the kernel's rule, `pane-workspace.ts:521`). With no match it does nothing; `dia-creator`'s meta repo is not a project, so its threads run no scripts.
- **Setup** (`directoryCreated`): keeps the project's scripts whose trigger is `BlockingSetup` or `AsyncSetup`, dropping `worktreeOnly` scripts when `worktree` is `None`. With none left it does nothing. Otherwise, before returning, it stores a new batch, appends `PluginItemAdded` (`itemId: batchId`, `plugin: 'dia-thread-scripts'`, `kind: 'script-batch'`), creates the batch's hold scope and acquires `holdRun(runId)` in it when a blocking script is present. It then forks the batch fiber into the plugin's scope, passing the hold scope. When the run is not live at that point, it records every script `ScriptStopped` and closes the hold instead of forking.
- **Thread close** (`opened`): adds a finalizer to the run's scope of each open that interrupts the run's batch fibers, including a batch Retry started, and closes its holds. Closing the run or the plugin therefore ends the batch and its hold. A finalizer of an earlier open that runs after a reopen does nothing.
- **Running a batch.** Scripts run in list order: a blocking script is awaited, an async script is forked and the next starts at once. A blocking `Stop` failure marks the remaining scripts `ScriptSkipped`, acquires `holdRun(runId, { failure: "Setup failed: <name> (exit <code>)" })` and then closes the plain hold. When the last blocking script finishes without a `Stop` failure, the hold closes. The fiber's `onInterrupt`, uninterruptible and bounded to 1 s, marks every `ScriptWaiting` or `ScriptRunning` script `ScriptStopped` and writes the batch. Setup interrupted by quit is not rerun at the next start; the batch shows `ScriptStopped` with Retry.
- **Killing.** Every script runs with `forceKillAfter: Duration.seconds(5)` and `stdin: 'ignore'`. Closing the batch fiber's scope kills each script's process tree while its shell is running (`NodeChildProcessSpawner` runs `taskkill /T /F` on Windows; on POSIX SIGTERM, then SIGKILL after `forceKillAfter`). On Windows a descendant that outlives its shell is left running (`NodeChildProcessSpawner.ts:24-26`). A hard crash of dia runs no finalizers. Blocking setup has no timeout; Stop and Send anyway end the wait.
- **Teardown** (`ending`): when `directory` no longer exists it does nothing. Otherwise it stores a `Teardown` batch, appends its `PluginItemAdded`, runs the project's `Teardown` scripts in list order with a `Duration.minutes(2)` timeout each, continues after a failure or timeout, then stops the terminals this plugin opened for the run.
- **Process.** `ChildProcess.make` through the platform shell (`powershell.exe -NoLogo -NoProfile -Command` on Windows, `$SHELL -c` or `/bin/sh` elsewhere, as `plugins/dia-terminals/shell.ts`), with `cwd` = `directory`, `extendEnv: true`, and `env` carrying only `DIA_PROJECT_ROOT`, `DIA_THREAD_ID`, and `DIA_WORKTREE_PATH` when a worktree exists. On Windows the command is followed, on its own line, by `if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }`, so a failed cmdlet exits 1 and a native program's code is reported (`docs/reasoning/2026-12-12-powershell-command-exit-code.md`).
- **Storage.** Settings in `<dataDir>/settings.json` (pattern of `plugins/dia-worktrees/workspace-settings.ts`). Batches and script states in `<dataDir>/data.db` through `ctx.database`; output in a separate `script_output` table of chunks per `(batchId, scriptId)`, trimmed to the last 256 KiB, so a chunk is an insert and not a rewrite of the batch. At plugin start every stored `ScriptWaiting` or `ScriptRunning` script becomes `ScriptStopped`. On `RunDeleted` from `Runs.changes` the plugin deletes that run's batches and output.
- **Run button.** `RunScriptInTerminal` calls `terminals.open(runId, command, { env })`. `Terminals.open` gains an optional `{ env: Record<string, string> }` merged over `process.env`.
- **Agent tools.** This plugin registers two tools with `dia-tools` using `when: isRunScope`: `get_thread_scripts` returns the run's project scripts as JSON; `set_thread_scripts({ scripts })` decodes the list, calls `tools.requestApproval(scope, { title: 'Change <project> thread scripts', before, after })` with both lists as JSON, and saves only on `approved`.

### UI

- **Settings › Projects › <project>**: a `ProjectSettingsSlot` section "Thread scripts": an ordered list of rows (name, command, trigger, "Only in worktrees"), with add, edit, remove and reorder. Each action sends one `MoveScript`, `RemoveScript` or `SaveScript` naming its script by id, and the host applies it to the list it has saved at that moment, so two actions sent before the list redraws both take effect (draekien/dia#395).
- **Transcript**: a `TranscriptItemViewsSlot` view for `plugin: 'dia-thread-scripts'`, `kind: 'script-batch'`: the batch title ("Setup scripts" or "Teardown scripts"), one row per script with state icon, name, duration and a collapsible output pane that is open while the script runs or after it failed; Stop on a running script; Retry while `canRetry`; Send anyway while `hold` is not `NotHolding`; Run on each row.

## Internal decomposition (`dia-thread-scripts`)

- **settings** — owns the saved `ThreadScriptsSettings`: follow, save and update per project; `update` applies one change to the current list under a lock.
- **script-edits** — the pure move, remove and save changes to a list, by script id.
- **batches** — owns `ScriptBatch` records and their output in `data.db`: create, update script state, append output, follow, delete per run, reset unfinished states at start.
- **runner** — owns running one script as a process: command, environment, kill, timeout, output capture.
- **lifecycle** — owns which scripts a run's directory gets and the holds per batch; registers the `RunLifecycleHook`.
- **tools** — owns the two agent tools.
- **renderer** — the settings section and the transcript view.

## ADRs this design needs

- ADR-0101 — worktrees live until their thread is archived or deleted (amends ADR-0073 release timing and ADR-0074 `Runs.close`).
- ADR-0102 — plugin transcript items as stored agent items.
- ADR-0103 — run lifecycle hooks, `end` and `holdRun`.
- ADR-0104 — `dia-thread-scripts`: settings-only scripts, triggers, agent tools with approval.
- ADR-0105 — the `opened` run lifecycle hook (amends ADR-0103).

`docs/reasoning/2026-12-12-script-process-kill-limits.md` records the process-kill limits: `forceKillAfter`, and that Windows `taskkill /T` leaves descendants that outlive their shell.

## Design rationale

**Worktree release moves to thread end only** — the user's decision; it also keeps ignored files across restarts, which setup scripts would otherwise recreate on every start.

**Plugin items as stored agent items** — `PaneSignal`s are "stored and replayed only" (`run-events-seam.ts:10-13`) and history is rebuilt from `run_items` (`store.ts:459-464`), so only an item kept in `run_items` keeps its place after a restart, in archived threads, and through `/clear` and rewind. The kernel stores three strings it does not read, in the spirit of ADR-0066.

**One scoped `holdRun` with an optional failure** — the queue pause and the failure are released together, and opening the failure hold before closing the plain hold keeps the queue paused across the change. A plugin that is reloaded or fails closes its scopes, so a run is never left paused or failed by a plugin that no longer runs.

**`end` separate from `close`** — closing happens at quit and reload, when teardown must not run; ending happens only when a thread is archived or deleted.

**Tagged `trigger` instead of four booleans** — removes combinations with no meaning (`onFailure` on a teardown script, a script that is both setup and teardown).

## Rejected alternatives

- **Teardown on every release** — quit would wait for teardown scripts, and setup would rerun on every start.
- **Scripts inside `dia-worktrees`** — checkout threads have no worktree, so scripts that are not `worktreeOnly` would never run.
- **A rail card for the log** — the user chose the transcript.
- **A `PanePluginItem` signal** — signals are not folded after a restart (round 2 finding 1).
- **Plugin-held `afterSequence` anchors merged by dia-chat** — the renderer's transcript items carry no event sequence.
- **A checked-in scripts file** — the user chose dia settings, and a file in the checkout is editable by the agent.
- **A `GitOps.reattachWorktree` result that reports recreation** — `provision` and `restoreDirectory` check the path first, so the seam stays unchanged.
- **Separate `holdTurns` and `showFailure`** — always used together; two scopes left an ordering gap (round 2 finding 16).

## Refinement Record

**Round 1 — applied**
- *Correctness* — `createTab`'s `addTab` failure path leaked the worktree once the finalizer was removed; it now calls `removeWorktree`. `Runs.close` JSDoc and the `releaseWorktree` helper updated; amending ADR named.
- *Correctness* — unarchive reattaches in `restoreDirectory` before the run opens; added `markDirectoryCreated`.
- *Correctness* — the registry cannot tell recreated from reused; `provision` checks `fs.exists` first.
- *Correctness* — `directoryCreated` placement and the first-message race specified.
- *Correctness* — `end` releases the run lock before running teardown hooks.
- *Correctness* — hold scopes tied to a plugin-scoped fiber interrupted by the run's scope.
- *Correctness / Shallow interface* — queue pause specified against the existing `held` state; `AgentSession.holdTurns` scoped instead of a boolean command.
- *Correctness* — `clearErrored` clears only the failure the hold set.
- *Define Errors Out of Existence* — live flags removed from the stored batch; `NonEmptyArray`; stale states reset at start; batches deleted on `RunDeleted`.
- *Correctness* — `extendEnv: true`; Windows exit-code wrap marked unverified.
- *Correctness* — Windows tree-kill limits stated.
- *Correctness* — hook trigger excludes existing tabs without rows, routines and resumed runs.
- *Correctness* — notification condition stated as `dia-notifications` applies it.
- *Project rules* — named `TaggedStruct` members; `TranscriptItemView extends ListEntryFields`; JSDoc on exports.
- *Project rules* — `PaneMessage`, `PROTOCOL_VERSION`, `RUNS_FUNCTIONS`, `PLUGIN_API_VERSION` changes listed.
- *Minor* — no tab-close path exists; ADR-0066 wording; `Schema.Trim`; stale-id and archived-thread RPC behaviour; teardown rerun on failed removal; project lookup by `directoryKey`; tool ownership wording.

**Round 2 — applied**
- *Correctness (blocker)* — `PanePluginItem` signal was not folded after restart; replaced by a stored `PluginItem` agent item and `PluginItemAdded` event; criterion 12 added.
- *Correctness (blocker)* — a held queue had no release on hold close; `released` transition specified; criterion 3 says "exactly once".
- *Correctness (blocker)* — `resume` during a hold dropped the continue message; it now goes to the front of the queue; criterion 14.
- *Correctness* — the hold is acquired before the hook returns, not in the forked fiber.
- *Correctness* — `end` cannot take the kernel's `sessionStartLock`; the kernel keeps it around `close`, and an `ending` set refuses reopens; criterion 16.
- *Correctness* — `forceKillAfter`, `stdin: 'ignore'`, a Stop button; criterion 8 covers a script that ignores SIGTERM.
- *Correctness* — interrupt marks unfinished scripts `ScriptStopped`; Retry allowed after interruption, new hold before old closes; criterion 15.
- *Correctness* — every `PaneMessage` reader that would mistake a plugin message for an assistant turn is listed; `/clear` and rewind behaviour stated; criterion 13.
- *Correctness* — criterion 2 split by delete path.
- *Correctness* — `directory_created` column, set on archived rows, cleared after hooks, "no row" read before `upsert`.
- *Correctness* — `dia-creator`'s close-time release assumption flagged (unverified).
- *Correctness* — paused queue copy and `paused` field on `PaneMessageQueueChanged`.
- *Correctness* — hold count kept outside `QueueState`.
- *Correctness* — output stored as chunks in its own table; the `error` transcript message stays after the hold closes.
- *Project rules* — one ADR per decision listed, reasoning entry named, `PLUGIN_API_VERSION` file corrected, JSDoc requirement on every export.
- *Deep modules* — `holdTurns` and `showFailure` merged into `holdRun(runId, { failure? })`.
- *Testability* — criterion 5 split into a test (5a) and an app check (5b); criteria 11–16 added.

**Round 3 — applied**
- *Correctness (blocker)* — the store writes an item id before insert; `PluginItemAdded` carries a plugin-supplied `itemId`, and re-appends are idempotent.
- *Correctness (blocker)* — `run_items.kind` `CHECK` and `itemFromRow` named; migration rebuilds the table; handover and migration test stated.
- *Correctness* — `foldAgentEvent` and `partOfItem` sites named; full list of consumers checked.
- *Correctness* — `turn-progress.ts` added; `precedingReply` behaviour stated.
- *Correctness* — mid-turn plugin item: split the assistant message at that point, the same live and after restart, instead of looking past plugin items in the fold.
- *Correctness* — rewind parity test, accepted orphan batch, `queuePaused` field named.
- *Correctness* — `ensureLive` returns none without an `Errored` signal for an ending run; `withLive` rechecks.
- *Correctness* — paused `QueueIdle` keeps `held` true; stop and rewind keep `paused`; release runs `performActions`.
- *Project rules* — `PROTOCOL_VERSION` bump stated per PR.
- *Shallow interface* — `key` dropped; `itemId` is the plugin's id and the view receives it.

**Rejected:** none. **Escalated:** none.
