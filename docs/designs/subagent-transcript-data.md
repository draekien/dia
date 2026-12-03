# Subagent transcript data (module scope)

PR 2 of the sub-agent stack, issue #63 task 1. Base branch: `fix/subagent-stall-detection` (PR #323).

## Name and Purpose

Carry a subagent's own text, thinking and tool calls from the Agent SDK through the stored agent events into the pane chat state, nested under the `Agent` tool call that started the subagent, so PR 3 can render a subagent row with its transcript. A reopened agent shows the same nesting as the live pane.

This PR changes no rendering. The pane still draws the `Agent` row as today; the nested steps sit in the state, unrendered, until PR 3.

## SDK behaviour this relies on

Observed with Agent SDK 0.3.311 driving the local Claude Code install, a prompt that spawns one subagent which says a line, runs `echo hi`, and answers (probe saved outside the repo; this PR records it as `docs/reasoning/2026-12-03-subagent-sdk-messages.md` and indexes it in `docs/REASONING.md`):

| SDK message | `parent_tool_use_id` | Content |
| --- | --- | --- |
| `assistant` (main) | `null` | `tool_use` `Agent` `toolu_01Xf…` |
| `system` `task_started` | `null` | `tool_use_id: toolu_01Xf…` |
| `user` | `toolu_01Xf…` | `text` block: the prompt sent to the subagent |
| `assistant` | `toolu_01Xf…` | `thinking` (only with `forwardSubagentText`) |
| `assistant` | `toolu_01Xf…` | `text` "Running the requested command now." (only with `forwardSubagentText`) |
| `system` `task_progress` | `null` | `tool_use_id: toolu_01Xf…`, `last_tool_name: Bash` |
| `assistant` | `toolu_01Xf…` | `tool_use` `Bash` `toolu_019R…` |
| `user` | `toolu_01Xf…` | `tool_result` for `toolu_019R…` |
| `assistant` | `toolu_01Xf…` | `text` "The command ran and printed "hi"." |
| `system` `task_notification` | `null` | `status: completed` |
| `user` (main) | `null` | `tool_result` for `toolu_01Xf…` |

- In the probe a subagent emitted no `stream_event` frames, with or without `forwardSubagentText`; its tool calls arrived only as whole `assistant` messages, one content block per message. sdk.d.ts:1911 documents only "assistant/user messages", so the reducer also ignores a parented `stream_event` (see Behaviour).
- Without `forwardSubagentText`, only the `tool_use` and `tool_result` blocks are emitted.
- A subagent's `tool_progress` carries `parent_tool_use_id` = the `Agent` call and `tool_use_id` = the subagent's own tool call (sdk.d.ts `SDKToolProgressMessage`).

## Problem in the current code

| Where | Today | With `forwardSubagentText: true` and no other change |
| --- | --- | --- |
| `session.ts:490-512` `query` options | option not set; subagent text is never sent | — |
| `reducer.ts:452` `assistant` branch | a subagent `assistant` message with only `tool_use` joins to empty text and returns `[]` | subagent text becomes a top-level `AssistantMessageReceived`; the recorder stores it as a main-thread message (`recorder.ts:411` reuses `state.text`) |
| `reducer.ts:453` | `lastAssistantUuid = message.uuid` for subagent messages too | same; a user message steered in while a subagent runs gets a sidechain uuid as `resumeAnchorUuid` |
| `reducer.ts:498-521` `user` branch | subagent `tool_result` blocks match no pending call and are dropped | same |
| `reducer.ts:294` | subagent `tool_progress` dropped | same |

## Success criteria

1. The session passes `forwardSubagentText: true`.
2. For a subagent `assistant` message, the reducer emits its text, thinking and tool start carrying the `Agent` call's id as `parentToolCallId`; for a subagent `tool_result`, a tool completion carrying it. A main-thread message produces exactly what it produces today.
3. No subagent text or thinking becomes a top-level message, in the live pane or in a reopened one.
4. A subagent's `tool_progress` sets `elapsedSeconds` on its own nested tool call.
5. Stored events and items keep `parentToolCallId`; events and items stored before this change still decode, with no parent.
6. The pane chat state holds each subagent's steps, in arrival order, under the `Agent` tool-call part that started it; two parallel subagents keep separate steps.
7. `paneChatStateFromItems` on the stored items of a finished turn gives the same messages, parts and nested steps as the live fold of that turn's events (ignoring `startedAt`/`endedAt`/`elapsedSeconds`/`detail`, which only the live fold sets).
8. The sidebar run summary does not change: a nested tool call does not replace the run's activity (deciding what the sidebar shows for a subagent is #63 task 3, a follow-up issue).
9. While the turn is loading, `turnProgressSignature` changes when a subagent step is added or finishes, or when a running nested tool call reports `elapsedSeconds`.

## Interface

### Session protocol — `src/host/session/protocol.ts`

```ts
/** …existing doc… `parentToolCallId`, when present, is the `Agent` tool call whose subagent made this call. */
export const ToolCallStarted = Schema.TaggedStruct('ToolCallStarted', {
  toolCallId: Schema.String,
  toolName: Schema.String,
  parentToolCallId: Schema.optional(Schema.String)
})

/** …existing doc… `parentToolCallId` as on {@link ToolCallStarted}. */
export const ToolCallCompleted = Schema.TaggedStruct('ToolCallCompleted', {
  …existing fields,
  parentToolCallId: Schema.optional(Schema.String)
})

/** Emitted by a pane's agent session for one complete block of text (`kind: 'text'`) or extended thinking (`kind: 'thinking'`) a subagent produced. `parentToolCallId` is the `Agent` tool call that started the subagent. A subagent's text never streams, so each block arrives once, whole. */
export const SubagentContentReceived = Schema.TaggedStruct('SubagentContentReceived', {
  parentToolCallId: Schema.String,
  kind: Schema.Literals(['text', 'thinking']),
  text: Schema.String
})
```

`SubagentContentReceived` joins `OutboundMessage`. Main-thread text keeps `AssistantTextDelta`/`AssistantMessageReceived`; a separate tag keeps the recorder's main-thread streaming state (`state.text`, `state.reasoning`) out of the subagent path, and `Match.exhaustive` in `live-run.ts` forces every consumer to decide what to do with it (`live-run.ts` maps it to `Option.none()`, like the other recorded messages).

### Agent events and items — `src/shared/domain/agent-event.ts`

`MessageUpdated`, `ReasoningUpdated`, `ToolCallStarted`, `ToolCallCompleted`, `MessageItem`, `ReasoningItem` and `ToolCallItem` each gain:

```ts
parentToolCallId: Schema.optional(Schema.String)
```

documented as: "The `Agent` tool call whose subagent produced this item; absent for the agent's own items." An event or item stored before this change has no field and decodes as the agent's own.

### Pane chat state — `src/shared/domain/pane-chat.ts`

```ts
const toolCallFields = {
  type: Schema.Literal('tool-call'),
  toolCallId: Schema.String,
  …the other existing ToolCallPart fields, unchanged
}

/** A tool call a subagent made. The fields mean what they mean on {@link ToolCallPart}. */
export const SubagentToolCallPart = Schema.Struct(toolCallFields)
export type SubagentToolCallPart = typeof SubagentToolCallPart.Type

/** One step of a subagent's work: its text, its thinking, or a tool call it made. Branch on `type`. */
export const SubagentStep = Schema.Union([TextPart, ThinkingPart, SubagentToolCallPart])
export type SubagentStep = typeof SubagentStep.Type

export const ToolCallPart = Schema.Struct({
  ...toolCallFields,
  subagentSteps: Schema.optional(Schema.Array(SubagentStep))
})
```

`ToolCallPart`'s JSDoc gains: "`subagentSteps`, on a call that started a subagent, holds that subagent's steps in arrival order; absent until the first step arrives, and on every other call." The field is not named `steps`: `src/renderer/src/lib/turn-steps.ts` already uses "steps" for a turn's thinking and tool-call parts.

The type is one level deep: a step's tool call has no `subagentSteps`. The SDK lets a subagent start a subagent (`sdk.d.ts:6383` `spawn_depth`, `sdk.d.ts:6792` `parent_agent_id`). A message whose parent is a step, or whose parent is not in the pane, is left out of the pane state and still stored. Showing nested subagents is a follow-up. Whether a nested subagent's `parent_tool_use_id` names the nested `Agent` call is unverified.

`reducePaneChat` and `paneChatStateFromItems` keep their signatures. Their JSDoc gains: "An item or event with a `parentToolCallId` becomes a step of the tool-call part with that id instead of a part of its own; a `PaneToolCallUpdated` for a step's tool call updates that step."

`PROTOCOL_VERSION` in `src/shared/ipc/rpc.ts` goes from `0.0.35` to `0.0.36`: `PaneChatSnapshot` and `PaneAgentEvent` change shape.

## Behaviour

### Reducer — `plugins/dia-claude-code/reducer.ts`

The reducer keeps, per pending tool call, the `parentToolCallId` it started under (`pendingToolCalls` value gains `parentToolCallId?: string`), and `completeToolCall` copies it onto `ToolCallCompleted`.

| SDK message | Emits |
| --- | --- |
| `assistant`, parent `P`, `thinking` block with non-empty text `t` | `SubagentContentReceived { parentToolCallId: P, kind: 'thinking', text: t }` |
| `assistant`, parent `P`, `text` block `t` (non-empty) | `SubagentContentReceived { parentToolCallId: P, kind: 'text', text: t }` |
| `assistant`, parent `P`, `tool_use` block `{id, name, input}` | `ToolCallStarted { toolCallId: id, toolName: name, parentToolCallId: P }`, then `ToolCallUpdated { toolCallId: id, input }`; registers `id` as pending with parent `P` |
| `assistant`, parent `P`, any other block (`redacted_thinking`, …) | nothing |
| `stream_event`, parent `P` | nothing |
| `user`, parent `P`, `tool_result` for a pending call | `ToolCallCompleted { …, parentToolCallId: P }` |
| `user`, parent `P`, any other content (the prompt) | nothing — the prompt is already the `Agent` call's `input.prompt` |
| `tool_progress`, parent `P` | `ToolCallUpdated { toolCallId: tool_use_id, elapsedSeconds }` (the filter at `reducer.ts:294` is removed) |
| `result` | `flushPendingToolCalls` completes every pending call, each with its `parentToolCallId`, as it does today for calls without a parent. A subagent call still in flight when `result` arrives (a background subagent) closes with empty output, like a main-thread call, and its later `tool_result` is dropped; a background subagent's later messages register and complete their own calls normally. Whether a background subagent's messages arrive after `result` is unverified. |

Blocks of one message are emitted in block order. A subagent `assistant` message does not update `lastAssistantUuid`, which must stay a main-conversation uuid; its `error` still sets `parkCause` as today. `trackTurnStatus` replaces its tag lookup with a predicate: `ENDS_TURN_STATUS.has(outbound._tag) && !(outbound._tag === 'ToolCallStarted' && outbound.parentToolCallId !== undefined)`, so a subagent's tool start does not clear the main turn's status (for example `Compacting`). `SubagentContentReceived` is not in `ENDS_TURN_STATUS`. The emissions use `.make` with a conditional spread (`...(parent !== undefined ? { parentToolCallId: parent } : {})`). The `makeSessionEventReducer` JSDoc gains: "A subagent's messages (non-null `parent_tool_use_id`) become `SubagentContentReceived` and tool-call messages carrying `parentToolCallId`; they never change the main conversation's resume anchor." The `assistant`, `user` and `tool_progress` rows of `docs/designs/agent-sdk-message-display.md` are updated to match. `docs/designs/live-agent-event-writes.md` gains rows for `SubagentContentReceived` and parented `ToolCallStarted`/`ToolCallCompleted`, and its sentence "Subagent text reaches the stream as `AssistantMessageReceived` …" (line 59) is replaced. `docs/glossary.md` gains: "Subagent | A session the agent starts with the `Agent` tool; its text and tool calls nest under that tool call". Every main-thread message (`parent_tool_use_id === null`) produces exactly what it produces today.

### Session — `plugins/dia-claude-code/session.ts`

`query` options gain `forwardSubagentText: true`. The tool-call debug log (`session.ts:582-588`) adds `parentToolCallId`.

### Recorder — `plugins/dia-run-events/recorder.ts`

| Protocol message | Stored entry |
| --- | --- |
| `SubagentContentReceived` `kind: 'text'` | `MessageUpdated { itemId: <new uuid>, message: { role: 'assistant', content: text }, streaming: false, parentToolCallId }` |
| `SubagentContentReceived` `kind: 'thinking'` | `ReasoningUpdated { itemId: <new uuid>, text, streaming: false, parentToolCallId }` |
| `ToolCallStarted` with parent | `ToolCallStarted { …, parentToolCallId }`; `openTools` remembers the parent |
| `ToolCallCompleted` with parent | `ToolCallCompleted { …, parentToolCallId }`, with `sourceUuid` as today |
| run stops with a subagent call open | the finalizer's `ToolCallCompleted` carries the parent |

`SubagentContentReceived`, and a `ToolCallStarted` or `ToolCallCompleted` with a parent, neither read nor close `state.text` or `state.reasoning`: the main thread may still be streaming. `SubagentContentReceived` entries carry no `sourceUuid` (the message has no `sourceId`); catch-up never reads the sidechain transcript (`transcript.ts:249`), so there is nothing to deduplicate against. A subagent `ToolCallCompleted` carries the `sourceId` of the sidechain `user` message it came from, like any completion. Neither affects the transcript cursor, which the recorder reads from the main transcript's tail (`recorder.ts:265-275`). Log at debug: "Recorded a subagent step" with `runId`, `parentToolCallId` and the event tag. The pane folds are pure and cannot log; an event they leave out (unknown parent) is still in the store.

### Store — `plugins/dia-run-events/store.ts`

`itemWriteOf` copies `parentToolCallId`, when present, into each item's payload, so `itemFromRow` decodes it onto the item. No schema migration: the field lives in `payload_json`.

### Pane chat fold — `src/shared/domain/pane-chat.ts`

A shared private helper adds or updates a step under the top-level part whose `toolCallId` is `parentToolCallId`, searching every message. Live fold (`foldAgentEvent`) and `paneChatStateFromItems` both use it. A parented `MessageUpdated`, `ReasoningUpdated`, `ToolCallStarted` or `ToolCallCompleted` goes to the helper before the top-level path, so it never reaches `appendAssistantPart`; in `paneChatStateFromItems` the parent check comes before the `role === 'user'` branch. For `PaneToolCallUpdated`, `reducePaneChat` tries `withItemMessage` first and falls back to the helper. `holdsItem` and `partItemId` keep checking top-level parts only.

| Input | Result |
| --- | --- |
| `MessageUpdated` (assistant) / `ReasoningUpdated` with parent `P` | a text / thinking step with that `itemId` is added to `P`'s `subagentSteps`, or its content replaced if it is already there |
| `ToolCallStarted` with parent `P` | a running tool-call step is added to `P`'s `subagentSteps`, unless one with that id is there |
| `ToolCallCompleted` with parent `P` | the step is marked done with input, output, isError (added done if absent) |
| `PaneToolCallUpdated` for a step's id, while loading | the step's input / elapsedSeconds / detail are set |
| `P` not a top-level tool-call part | state unchanged |
| item with parent `P` in `paneChatStateFromItems` | becomes a step of `P` (shown finished, like top-level items); never opens or joins an assistant message |

A step never changes `isLoading`, never opens an assistant message, and never makes the main text that follows it start a new message: `Agent` call, steps, then main text → one assistant message `[Agent(subagentSteps…), text]`, live and reopened.

### Run summary — `src/shared/domain/run-summary.ts`

`foldToolActivity` returns `summary` unchanged for a `ToolCallStarted`/`ToolCallCompleted` with a `parentToolCallId`.

### Other consumers, unchanged

- `plugins/dia-creator/turn-changes.ts:301` notes a plugin tool (`PLUGIN_TOOLS`) that a subagent completed for the open Creator turn, as it does for the main agent. This is intended: the plugin was used in that turn.
- `plugins/dia-text-generation/auto-title.ts:21` reads only user messages; subagent messages are assistant messages.
- `src/renderer/src/lib/turn-steps.ts`, `steps-section.tsx` and `task-list-card.tsx` walk top-level parts and ignore `subagentSteps`.
- `src/renderer/src/plugin-api.ts:133` re-exports `ToolCallPart`; PR 3 adds `SubagentStep` there when it renders steps.

### Turn progress — `plugins/dia-chat/turn-progress.ts`

The segment lists every tool-call part that is running or has `subagentSteps`, as `[toolCallId, elapsedSeconds, detail, subagentSteps.length, running steps as [toolCallId, elapsedSeconds, detail]]`, so a new subagent step, a step finishing, or a subagent's long tool call reporting `elapsedSeconds` keeps the stall actions hidden, also under an `Agent` part that is already done. Like the existing segment, it is read only while the turn is loading: a background subagent's updates after the turn ends reach neither the state (`pane-chat.ts:691`) nor the stall actions, which show only during a turn.

## Tests

| File | Case | Criterion |
| --- | --- | --- |
| `reducer.test.ts` | the probe's subagent message sequence (fixtures typed as `SDKMessage`) gives, in order: started+updated(input) for `Bash` with parent, `SubagentContentReceived` text/thinking with parent, completed with parent | 2 |
| `reducer.test.ts` | a subagent `assistant` with text emits no `AssistantMessageReceived` | 3 |
| `reducer.test.ts` | a subagent `user` text prompt emits nothing (no `CheckpointAvailable`) | 2 |
| `reducer.test.ts` | a user turn after a subagent `assistant` message carries the main thread's last uuid as `resumeAnchorUuid` | 2 |
| `reducer.test.ts` | a subagent `tool_progress` emits `ToolCallUpdated` for its own `tool_use_id` (replaces "ignores progress for a tool running inside a subagent", line 703) | 4 |
| `reducer.test.ts` | a parented `stream_event` text delta emits nothing | 3 |
| `reducer.test.ts` | a subagent tool start while a turn status is set emits no `TurnStatusChanged { label: null }` | 2 |
| `reducer.test.ts` | `result` with a pending subagent call completes it with its parent | 2 |
| `session.test.ts` | `query` receives `forwardSubagentText: true` | 1 |
| `recorder.test.ts` | `SubagentContentReceived` while main text is streaming stores a new message item with the parent and leaves the main text item open | 3, 5 |
| `recorder.test.ts` | a parented `ToolCallStarted` while main reasoning streams leaves the reasoning item open | 3 |
| `recorder.test.ts` | `SubagentContentReceived` entries carry no `sourceUuid` | 5 |
| `recorder.test.ts` | the finalizer completes an open subagent call with its parent | 5 |
| `store.test.ts` | items written from parented events read back with `parentToolCallId`; a row written without it reads back with none | 5 |
| `pane-chat.test.ts` | live fold: `Agent` start, two child steps, main text → one assistant message, `Agent` part has 2 `subagentSteps`, text is the next part | 3, 6 |
| `pane-chat.test.ts` | two parallel `Agent` calls with interleaved children keep each child under its own parent, in order | 6 |
| `pane-chat.test.ts` | `PaneToolCallUpdated` for a step's id sets the step's `elapsedSeconds` | 4 |
| `pane-chat.test.ts` | events folded live vs `paneChatStateFromItems` of the same stored items give equal messages (times stripped) | 7 |
| `pane-chat.test.ts` | a child event whose parent is unknown leaves the state unchanged | 6 |
| `run-summary.test.ts` | a parented `ToolCallStarted` leaves the summary unchanged | 8 |
| `turn-progress.test.ts` | an `elapsedSeconds` update to a running step changes the signature | 9 |
| `turn-progress.test.ts` | a new text step under a running `Agent` part changes the signature | 9 |
| `turn-progress.test.ts` | with `isLoading` true, a new step under a done `Agent` part changes the signature | 9 |
| `reducer.test.ts` | `result` with a pending subagent call whose `Agent` call already completed (an interrupt) completes it with its parent | 2 |
| `store.test.ts` | a parented event sequence (`Agent` start, step text, step tool start and completion, `Agent` completion, main text) appended, read back with `readHistory` and passed to `paneChatStateFromItems`, equals `reducePaneChat` over the same events, times stripped | 7 |

Criterion 1 and 2 are also checked in the app (Verify): a prompt that spawns a subagent; `window.dia` snapshot of the pane's chat state shows the `Agent` part with steps, and after a restart the reopened pane shows the same steps.

## Design Rationale

**Optional field on stored events, not new event tags.** The user chose "agent events gain an optional parent tool-call id". The item projection (`run_items`, `paneChatStateFromItems`, rewind) works on items unchanged; a parented item is the same kind of item placed under its parent.

**One new protocol tag for text, optional parent on tool tags.** The recorder handles a subagent's text differently from main text (no streaming state, a new item per block), so it gets its own tag. Tool calls are handled the same way with or without a parent (open, complete, finalize), so they carry an optional field the recorder copies through. Both carry `parentToolCallId`; the field has that name on protocol message, event, item and part.

**Steps in the pane state, one level deep.** PR 3 needs each subagent's steps next to its `Agent` part; nesting them in `ToolCallPart.subagentSteps` keeps `withItemMessage` routing and message grouping as they are. A recursive schema would let the pane show nested subagents, which PR 3's row does not design for; their events are stored, so a later change can show them.

**Sidebar unchanged.** What the sidebar shows for a subagent is #63 task 3, now a follow-up issue; this PR keeps today's behaviour.

**No catch-up for subagent steps.** Out of scope by the user's decision; a turn that ran while dia was closed shows its `Agent` calls without steps.

## Refinement Record

**Round 1**

Applied
- *Correctness* (major): the reducer test "ignores progress for a tool running inside a subagent" (`reducer.test.ts:707`) contradicts criterion 4; the tests table now replaces it.
- *Correctness* (major): the `sourceUuid` rationale cited the cursor wrongly; the cursor comes from the main transcript's tail (`recorder.ts:265-275`), and today no subagent completion is stored. Rationale rewritten.
- *Correctness* (major): the recorder's `ToolCallStarted`/`ToolCallCompleted` cases call `closeReasoning()`; a parented call no longer does. Test added.
- *Correctness* (major): skipping `parkCause` for subagent messages was an unrequested change; only `lastAssistantUuid` is skipped now.
- *Project rules* (major): `docs/designs/agent-sdk-message-display.md`, the reducer JSDoc and the `docs/REASONING.md` index are now updated by this PR.
- *Project rules* (major): `SubagentToolCallPart` and `ToolCallPart` now share one `toolCallFields` record instead of a parallel field list.
- *Correctness* (minor): a parented `stream_event` is ignored; the no-stream claim is scoped to the probe; "Claude Code 2.1.335" replaced with "the local Claude Code install".
- *Correctness* (minor): `ENDS_TURN_STATUS` applies only to an unparented `ToolCallStarted`. Test added.
- *Correctness* (minor): turn progress now also counts `subagentSteps.length`. Test added.
- *Correctness* (minor): line citations corrected.
- *Correctness* (minor): other consumers listed (Creator turn changes, auto-title, renderer step walkers, plugin-api re-export); the session debug log gains `parentToolCallId`.
- *Project rules* (minor): conditional spreads with `.make` stated.
- *Names as Documentation* (minor): `steps` renamed `subagentSteps`; "steps" already names a turn's thinking and tool parts in `turn-steps.ts`.
- *Minimize Complexity* (minor): the rationale notes the shared field name.

Rejected
- *Logging* (minor): a store debug log per parented item, and a recorder warning for a parent missing from `openTools`. The store projects every item through one generic path, and the recorder's debug line per subagent step already traces it. A parent missing from `openTools` happens after a restart mid-turn and is not a fault. The spec states that the pure folds leave out unknown-parent events and that the store still holds them.
- *Define Errors Out of Existence* (minor): restricting steps to a part named `Agent`. The parent id comes from the SDK's `parent_tool_use_id`, which only names calls that started a subagent; checking a tool name would hard-code a name Claude Code has already changed once (`Task` to `Agent`).

**Round 2**

Applied
- *Correctness* (major): the SDK does support nested subagents (`sdk.d.ts:6383` `spawn_depth`, `:6792` `parent_agent_id`). The one-level claim is replaced; nested steps are left out of the pane, still stored, and showing them is a follow-up.
- *Correctness* (minor): stated how `reducePaneChat` and the folds route parented events and `PaneToolCallUpdated` to the step helper.
- *Correctness* (minor): stated the `trackTurnStatus` predicate.
- *Correctness* (minor): turn progress now also covers steps under a done `Agent` part (a background subagent). Test added.
- *Correctness* (minor): `result` no longer completes the calls of a subagent whose `Agent` call already returned (background). Test added; the remaining SDK behaviour is marked unverified.
- *Testing* (minor): added a store round-trip test for criterion 7.
- *Project rules* (minor): `docs/designs/live-agent-event-writes.md` and `docs/glossary.md` added to the update list.
- *Correctness* (minor): citations corrected.
- *Names as Documentation* (minor): `SubagentTextReceived` renamed `SubagentContentReceived`, since it also carries thinking.

**Round 3**

Applied
- *Correctness* (major): the round-2 `result` rule left an interrupted foreground subagent's call pending forever, because the reducer cannot tell a background `Agent` call from a foreground one that completed with calls still open. `result` again completes every pending call; the background limit is stated and marked unverified. Test changed to the interrupt case.
- *Correctness* (minor): stated that the turn-progress segment is read only while loading; the done-`Agent` test sets `isLoading`.

Rejected
- *Correctness* (minor): the order-dependence of a "still pending" check. The rule it applied to was removed by the round-3 major finding.
