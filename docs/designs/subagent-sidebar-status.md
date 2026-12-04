# Subagent sidebar status

**Status:** accepted · **Issue:** #326 (task 3 of #63)

## Purpose

Keep a thread's sidebar row `Working` while a subagent its agent started is still running after the turn ended, with a second line that counts those subagents. Map Claude Code's `<AgentCallId>-heartbeat-<n>` progress onto the `Agent` call it names, so a running subagent card's time is never lower than Claude Code reports. Issue #326 asks for both.

## Scope

In scope:

- `RunSummary` tracks the top-level `Agent` calls that are running, and whether the turn that started them has ended.
- The thread row's second line reads `1 subagent running` or `<n> subagents running` while the turn has ended and subagents still run.
- The Claude Code reducer maps a heartbeat `tool_progress` to the `Agent` call.
- `subagentOf` uses the call's `elapsedSeconds` as a lower bound on a running card's time.
- Readers of `StatusWorking` now also see a thread whose only activity is a running subagent: the Working filter (`plugins/dia-threads/overview.ts:19`, `filter-popover.tsx:20,29`) and the busy-thread warning of the new-thread page (`plugins/dia-chat/new-thread-page.tsx:559`, `busyThreadIn`). This is intended: a running subagent can still change the workspace. Neither reader's code changes, so neither gets a new test.

Out of scope:

- A list of background tasks from `background_tasks_changed`: its entries carry no `tool_use_id` (`sdk.d.ts:3805-3826`), so they cannot be joined to an `Agent` call.
- Nested subagents (spawn depth 2): only `Agent` calls with no `parentToolCallId` count.
- Sending a message to a subagent, or stopping one.
- Showing `Working` during a turn Claude Code starts by itself (see Unverified).
- Persisting the subagent set: after a restart the Claude Code process is gone, and every summary starts idle (`run-summaries.ts:65-68`).

## User journey

1. The user sends a prompt in thread `Refactor store` and switches to another thread.
2. The agent starts two subagents with `run_in_background: true`; its turn ends. The `Refactor store` row keeps its pulsing `Working` dot and its second line reads `2 subagents running`. Tooltip and collapsed-rail accessible name: `Refactor store, Working, 2 subagents running` (with the project prefix when shown). Expanded accessible name: `Refactor store, Working. 2 subagents running`.
3. One subagent finishes: the line reads `1 subagent running`.
4. The last one finishes: the row reads `Finished` (green), or `Idle` when it is the visible tab, with its last activity line. If the agent starts a follow-up turn to read the results, the row stays `Finished` (`Idle` on the visible tab) until that turn's `Completed` arrives.
5. The user opens the thread and reads the results on the subagent cards.

## Interface

### `src/shared/domain/run-summary.ts`

```ts
/**
 * The top-level subagents a tab's agent has running: the ids of the `Agent` calls that started
 * them, and `turnEnded`, true once the turn that started them has ended while they still run.
 */
export const RunningSubagents = Schema.Struct({
  toolCallIds: Schema.NonEmptyArray(Schema.String),
  turnEnded: Schema.Boolean
})
export type RunningSubagents = typeof RunningSubagents.Type

/**
 * How many subagents the agent has running after its turn ended, for a row that is `Working` only
 * because of them; `undefined` while the turn runs, when no subagent runs, or when the status is
 * not `Working`.
 */
export const subagentsRunningAfterTurn = (summary: RunSummary): number | undefined
```

`RunSummary` gains `subagents: Schema.optional(RunningSubagents)`, absent while none runs. Its JSDoc adds: "`subagents`, present while a subagent the agent started runs, keeps the row `Working` after the turn ends; read it through `subagentsRunningAfterTurn`." `subagentsRunningAfterTurn` is the only reader of `RunSummary.subagents` outside `foldSummary`.

`foldSummary` rules (only `PaneAgentEvent`s with no `parentToolCallId` and `toolName === 'Agent'` touch `subagents`):

| Event | `subagents` | `status` |
| --- | --- | --- |
| `ToolCallStarted` `Agent` | add the id unless it is in the set; `turnEnded` stays as it was, `false` when the field was absent | unchanged |
| `ToolCallCompleted` `Agent`, id in the set, others remain | remove the id | unchanged |
| `ToolCallCompleted` `Agent`, last id, `turnEnded: true`, status `StatusWorking` | removed | `StatusFinished` |
| `ToolCallCompleted` `Agent`, last id, otherwise | removed | unchanged |
| `PaneAttentionChanged` `Completed`, `subagents` present | `turnEnded: true` | `StatusWorking` |
| `PaneAttentionChanged` `Completed`, absent | absent | `StatusFinished` (today) |
| `PaneAttentionChanged` `Errored` / `Crashed` | removed | `StatusFailed` (today) |
| `PaneUserMessagesSent` | `turnEnded: false` | `StatusWorking` (today) |

Every other rule is unchanged. `foldToolActivity` still runs on the same events, so after the last completion the activity line is the `Agent` call's (`Agent`), unless the activity is a `Todo`. A completion for an id not in the set changes nothing. Removal re-narrows the filtered ids with `Array.isReadonlyArrayNonEmpty` and drops the field when empty, through a private `withoutSubagents` of the same shape as `withoutParked`. `RunSummariesLive` applies `shownIfVisible` (`markShown` for the visible tab) after each fold (`run-summaries.ts:125`), so a visible tab turns `Idle` instead of `Finished`.

The `Errored`/`Crashed` row drops the set because a `StatusFailed` row shows its reason, not a count, and a later completion for a dropped id changes nothing. A set present with a status other than `Working` is possible (a `Parked` tab returning to `Idle` keeps it, `run-summary.ts:181`); `subagentsRunningAfterTurn` returns `undefined` for it.

Every path that ends a session settles its open calls: the reducer's `end()` (`reducer.ts:684-692`, called from `session.ts:643-661`), a `conversation_reset` (`reducer.ts:542-547`) and the recorder's finalizer (`recorder.ts:563-579`) each emit `ToolCallCompleted`, so the set drains.

### `src/host/services/run-summaries.ts`

`publishChanges` logs `Effect.logDebug('Running subagents changed', { paneId, count })` when `subagentsRunningAfterTurn` differs between the previous and the next summary of a pane. The fold stays pure.

### `plugins/dia-threads/thread-row.tsx`

`secondLine` gains one case after `turnStatus` and before the activity line:

```ts
const running = subagentsRunningAfterTurn(summary)
if (running !== undefined) {
  return { text: `${running} ${running === 1 ? 'subagent' : 'subagents'} running`, mono: false }
}
```

Its JSDoc names the case: "the count of subagents still running after the turn ended".

### `plugins/dia-claude-code/reducer.ts`

`HEARTBEAT_SUFFIX = /-heartbeat-\d+$/` is a module constant. `progressTarget` is defined inside `makeSessionEventReducer` next to `runsInBackground`, because it reads `pendingToolCalls`:

```ts
const progressTarget = (toolUseId: string): string => {
  const agentCallId = toolUseId.replace(HEARTBEAT_SUFFIX, '')
  return agentCallId !== toolUseId && pendingToolCalls.get(agentCallId)?.name === 'Agent'
    ? agentCallId
    : toolUseId
}
```

The `tool_progress` branch of `stepNotice` emits `ToolCallUpdated.make({ toolCallId: progressTarget(message.tool_use_id), elapsedSeconds: message.elapsed_time_seconds })`. An id whose prefix names no pending `Agent` call passes through unchanged, as today. The reducer's JSDoc adds one sentence: a heartbeat `tool_progress` (`<id>-heartbeat-<n>`) updates the `Agent` call `<id>`.

`reducePaneChat` already applies a `PaneToolCallUpdated` to a running call after its turn ended (`pane-chat.ts:872`, `docs/designs/subagent-row.md`), so a background subagent's heartbeat reaches its card.

### `plugins/dia-chat/subagents.ts`

`subagentOf`'s `elapsedMs` for a running subagent becomes the larger of `nowMs - startedAt` (when both are known) and `elapsedSeconds * 1000` (when known); `undefined` when neither is known. A settled subagent keeps `endedAt - startedAt`. The `Subagent.elapsedMs` JSDoc adds: "while running, never less than the time Claude Code last reported".

### `src/shared/ipc/rpc.ts`

`PROTOCOL_VERSION` `0.0.36` → `0.0.37`: `GetRunSummaries` returns `RunSummary` (`rpc.ts:147`), which changes shape.

## Docs

- `.impeccable/design-full.md`, Sidebar, **Row** bullet: after "else the activity line (…)", add "; a working agent whose turn ended while subagents it started still run reads `2 subagents running` (`1 subagent running` for one), in sans".
- `docs/designs/threads.md`, `foldSummary` rules table: the `PaneAttentionChanged` `Completed` row reads "status `StatusFinished`, or `StatusWorking` while a top-level `Agent` call runs (`docs/designs/subagent-sidebar-status.md`)"; add a row for `PaneToolCallStarted`/`PaneToolCallCompleted` of a top-level `Agent` call (adds or removes it from the subagent set; the last removal after the turn ended sets `StatusFinished`); the `Errored`/`Crashed` row adds "drops the subagent set"; the `PaneUserMessagesSent` row adds "the subagents' turn has not ended". The interrupt note adds: an interrupted turn with a running background subagent reads `Working`.
- `docs/reasoning/2026-12-03-subagent-sdk-messages.md`: replace the Implication's last sentence, which says the heartbeat would have to be mapped, with one stating that the reducer maps it (`progressTarget`).

## Success criteria

| # | Criterion | Observed in |
| --- | --- | --- |
| 1 | A turn ends (`Completed`) with one top-level `Agent` call not completed: status `StatusWorking`, second line `1 subagent running` | `run-summary.test.ts`; `thread-row.test.ts`; app |
| 2 | That call's `ToolCallCompleted` arrives: status `StatusFinished`, second line `Agent` (the activity line) | `run-summary.test.ts`; app |
| 3 | A turn whose `Agent` calls all completed before `Completed`: `StatusFinished`, as before | `run-summary.test.ts` |
| 4 | A nested `Agent` call (with `parentToolCallId`) never enters the set | `run-summary.test.ts` |
| 5 | `tool_progress` `toolu_X-heartbeat-0`, `elapsed_time_seconds: 30`, with `toolu_X` a pending `Agent` call, emits `ToolCallUpdated { toolCallId: 'toolu_X', elapsedSeconds: 30 }`; with no such pending call, the id is unchanged | `reducer.test.ts` |
| 6 | A running subagent started 5 s ago with `elapsedSeconds: 30` shows `30s`; started 40 s ago, `40s` | `subagents.test.ts` |
| 7 | `PaneUserMessagesSent` with the set present: `turnEnded: false`; second line is the activity line | `run-summary.test.ts` |
| 8 | `Errored` with the set present: `StatusFailed`, `subagents` absent | `run-summary.test.ts` |
| 9 | Two `Agent` calls running at `Completed`, one completes: count `2`, then `1`, still `StatusWorking` | `run-summary.test.ts` |
| 10 | A duplicate `ToolCallStarted` for an id already in the set: count unchanged | `run-summary.test.ts` |

## Design rationale

**The set lives in the summary.** `foldSummary` is a pure fold over `RunSummary`; the turn-end decision needs to know which `Agent` calls are open at `Completed`, so that knowledge must be part of the folded state. Keeping it inside the summary keeps `RunSummariesLive`'s fold unchanged.

**`turnEnded` in `RunningSubagents`, not a new status.** The row must read `Working` (user decision), so `StatusWorking` stays the status and every `Record<RunSummaryStatus['_tag'], …>` (status indicator, rank, labels) stays unchanged. A `NonEmptyArray` and an absent field when empty make an empty running set unrepresentable.

**One reader.** `subagentsRunningAfterTurn` holds the "working only because of subagents" rule, so the row asks for a count and never inspects the set (Law of Demeter).

**Agent calls, not background tasks.** `PaneBackgroundTasksChanged` counts every non-ambient background task, shell and monitor tasks included, and keeps only `taskId` and `description` (`reducer.ts:463-470`). It cannot say `subagents`.

**Count only after the turn ends.** During a turn the activity line (the agent's latest tool call or todo) says more than a count; the subagent cards in the pane show the rest. `turnEnded` is stored because the fold sees a turn boundary only as `PaneUserMessagesSent` (start) and `Completed` (end); the status alone cannot say whether the turn that started the subagents is over.

**Heartbeat matched by id suffix and a pending `Agent` call.** The observed id is the `Agent` call id with `-heartbeat-<n>` (`docs/reasoning/2026-12-03-subagent-sdk-messages.md`). The SDK flags such messages with `heartbeat` (`sdk.d.ts:6456`) but names the call only through the id suffix. Requiring a pending `Agent` call for the prefix keeps a real tool id that happens to end in `-heartbeat-<n>` untouched.

## Unverified

- Whether an interrupt stops background subagents. If it does not, an interrupted thread reads `Working`, `N subagents running` until each reports `task_notification`.

- Observed on 2026-12-04 with SDK 0.3.311: Claude Code sent no heartbeat for a background subagent that ran for 77 s; a foreground subagent received `-heartbeat-0` at 30 s. The mapping therefore serves foreground subagents (`docs/reasoning/2026-12-03-subagent-sdk-messages.md`).
- Whether `heartbeat` is `true` on the observed message.
- A turn Claude Code starts after a background subagent finishes emits no `PaneUserMessagesSent`, so the row reads `Finished` while that turn runs (`live-run.ts:189-193`). Its `Completed` is dropped when it arrives less than 3 s after the previous one (`live-run.ts:400-407`, `attention.ts:241-256`). Whether the SDK starts such a turn was not observed.

## Refinement record

**Round 1 — applied**
- *Law of Demeter / Information Hiding* (blocker) — the row read `summary.subagents.toolCallIds.length` and repeated the fold's rule: added `subagentsRunningAfterTurn`, the only reader.
- *Correctness* (major) — a turn Claude Code starts itself sets no `Working`, and its `Completed` can be dropped: journey step 4 and Unverified state it.
- *Project rule (DESIGN docs, REVIEW.md)* (major) — no Docs section: added `.impeccable/design-full.md` Row copy and the reasoning entry update.
- *Correctness* — accessible name uses a full stop when expanded: corrected.
- *Correctness* — `progressTarget` reads `pendingToolCalls`, so it lives inside `makeSessionEventReducer`.
- *Correctness* — `heartbeat` flag noted in rationale and Unverified.
- *Correctness* — duplicate Started, non-empty re-narrowing and `withoutSubagents` stated.
- *Project rule (logging)* — `publishChanges` logs a change in the count.
- *Rationale* — why not `PaneBackgroundTasksChanged`; the heartbeat work is in #326.
- *Success criteria* — added 7–9.
- *Define Errors Out of Existence* — the stale-set case is stated and contained by the one reader.

**Round 2 — applied**
- *Correctness* (major) — `busyThreadIn` and the Working filter read `StatusWorking`: Scope states the intended change; `docs/designs/threads.md` added to Docs.
- *Correctness* — follow-up turn on the visible tab reads `Idle`: stated.
- *Correctness* — `foldToolActivity` sets the activity to `Agent` on the last completion: stated; criterion 2 names it.
- *Rationale* — why `turnEnded` is stored: stated.

**Round 3 — applied** (no blocker or major; rounds end)
- *Docs* — the `threads.md` change covers every row the new rules alter.
- *Correctness* — an interrupted turn with a running background subagent reads `Working`: stated in Docs and Unverified.
- *Wording* — `shownIfVisible`, not `markShown`, runs after each fold.
- *Success criteria* — added 10 (duplicate start).

**Round 3 — rejected**
- "Add a Docs bullet that commits this spec": the spec is written to `docs/designs/` at the gate by the workflow itself.

**Round 1 — rejected**
- Criterion "returns `undefined` for `StatusFinished` with a stale set" as its own row: folded into the `subagentsRunningAfterTurn` unit tests under criterion 1, not a user-observable criterion.
