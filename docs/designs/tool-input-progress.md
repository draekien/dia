# Tool input progress

**Status:** approved · **Issue:** #146

## Purpose

Show, while a tool call's input is still streaming, how much of it has arrived, and count each new amount as turn activity so the 30 s stall cue does not appear while data arrives. Record when the in-flight turn started in the pane's chat state, so the turn time on the activity line outside a steps section, and the delay before any elapsed time shows, keep their values when the pane remounts (a tab reselected) or the window reloads. A steps section's running summary keeps timing from its first part, as today (`plugins/dia-chat/pane.tsx:170-187`).

## Scope

In scope:

- The Claude Code reducer counts the UTF-8 bytes of each top-level tool call's streamed input and reports the count every time it crosses a multiple of 256 bytes.
- `ToolCallUpdated` (session protocol), `PaneToolCallUpdated` (IPC contract) and the pane chat's tool-call parts carry the count as `inputBytes`.
- `ToolCallLabel` shows `receiving input, 10.7 KB` after the tool name while a running call has a count and no input yet. The tool row and the running summary of the steps section show it. The subagent card's action line uses the same label but never has a count, because subagent steps get no `inputBytes`.
- `turnProgressSignature` changes when a running call's `inputBytes` changes.
- `PaneChatState.turnStartedAt` holds the time the in-flight turn started; the pane times the turn from it.
- A reasoning entry `docs/reasoning/2026-12-04-tool-input-streams-in-steps.md` (from `docs/reasoning/template.md`) holding the probe table and the finding that a 31.9 s Sonnet input crossed the 30 s stall threshold with no events, and its line in `docs/REASONING.md`.
- `.impeccable/design-full.md` Turn steps: Running summary and Tool rows describe `receiving input, <size>`, and that a new size counts as activity.
- A tool call whose input is still streaming when the turn's `result` arrives (an interrupt, an error) completes as an error. Since `704cd206` it completes at `result`, but with `isError: false`, so its row shows a check for a tool that never ran.

Out of scope:

- Ending a stalled turn automatically. The stall cue and its `Interrupt & retry` / `Resend` actions stay as they are.
- Input size for a subagent's tool calls: the reducer ignores stream events whose `parent_tool_use_id` is not null (`plugins/dia-claude-code/reducer.ts:638`).
- Storing `inputBytes`: like `elapsedSeconds` and `detail`, it is a live signal. The recorder keeps only `input` from `ToolCallUpdated` (`plugins/dia-run-events/recorder.ts:478-481`), so a Host snapshot has no `inputBytes` until the next update arrives. The renderer's chat atom outlives a remount by 30 s (`src/renderer/src/lib/pane-chat-atoms.ts:94`), so reselecting a tab keeps the count.
- The cause of the stall #146 reported. A probe on Claude Code 2.1.336 did not reproduce it (see the reasoning entry).

## Evidence

Probe of the Agent SDK 0.3.311 stream (`includePartialMessages: true`), Claude Code 2.1.336, recorded in `docs/reasoning/2026-12-04-tool-input-streams-in-steps.md`:

| Model | Prompt | `input_json_delta` events | Input bytes | Streamed for | Largest gap |
| --- | --- | --- | --- | --- | --- |
| `claude-haiku-5-5` | #146's 400 x `Write` | 65 | 547 | 1.5 s | — |
| `claude-sonnet-5` | `Write` of 1 to 2000, one per line | 637 | 10,977 | 31.9 s | 3.17 s |

The Messages API sends no token count until `message_delta`, after the last content block ([streaming](https://platform.claude.com/docs/en/build-with-claude/streaming), "Event types"), so the streamed input text is the only measure available while it arrives. On `main` the reducer emits nothing between `ToolCallStarted` and the `ToolCallUpdated` that carries the parsed input (`reducer.ts:659-662`), so the 31.9 s Sonnet input crosses `STALL_THRESHOLD` (30 s, `src/renderer/src/lib/turn-activity.ts:16`).

## User journey

1. The user is in another tab while an agent writes a long file. The sidebar row reads Working · `Write`.
2. They click the row. The pane opens; the running summary reads `● Write receiving input, 10.7 KB` (a mid-stream value) and the time reads `1m 12s`, the time since its section's first part (unchanged).
3. Before the first step of a turn, the activity line reads `Thinking… 1m 12s` from the turn's start, not from the pane's mount.
4. The size grows about every second. When the input is complete the label changes to `Write numbers.txt`.
5. If no new size arrives for 30 s after the last one (or after the pane mounted), the dot stops pulsing and `Interrupt & retry` and `Resend` appear, as today.

## Interface

### `src/shared/domain/agent-event.ts`

```ts
/** A count of UTF-8 bytes of a tool call's input that have arrived while it streams; positive. */
export const InputBytes = Schema.Int.check(Schema.isGreaterThan(0))
```

### `src/host/session/protocol.ts`

```ts
/** … `inputBytes`, while the call's input is still streaming, is how many UTF-8 bytes of it have arrived. An absent field leaves the row's value unchanged. */
export const ToolCallUpdated = Schema.TaggedStruct('ToolCallUpdated', {
  toolCallId: Schema.String,
  input: Schema.optional(JsonRecord),
  inputBytes: Schema.optional(InputBytes),
  elapsedSeconds: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String)
})
```

### `src/shared/ipc/contract.ts`

`PaneToolCallUpdated` gains `inputBytes: Schema.optional(InputBytes)` and the same JSDoc sentence. `plugins/dia-runs/live-run.ts` `turnProgressEvent` copies it when present, as it copies `elapsedSeconds`.

### `src/shared/domain/pane-chat.ts`

```ts
const toolCallFields = {
  …,
  inputBytes: Schema.optional(InputBytes),
  …
}

export const PaneChatState = Schema.Struct({
  …,
  isLoading: Schema.Boolean,
  turnStartedAt: Schema.NullOr(Schema.Number),
  …
})
```

- `ToolCallPart` JSDoc: "`inputBytes` is how many UTF-8 bytes of the input had arrived when the session last reported it while the input streamed. Read it only while `state` is `running`. Subagent steps never carry it."
- `PaneChatState` JSDoc: "`turnStartedAt` is when the in-flight turn started, in epoch milliseconds: set when `isLoading` turns true, null while it is false. `isLoading` true with `turnStartedAt` null occurs only when `reducePaneChat` ran without `now`."
- `emptyPaneChatState.turnStartedAt` is `null`. Every producer of `PaneChatState` spreads `emptyPaneChatState` (`paneChatStateFromItems`, `pane-chat.ts:354`, and the test helpers), so none needs another change.
- `updatedCall` copies `event.inputBytes` when present.
- The current switch of `reducePaneChat` becomes a private `foldPaneChat` with no JSDoc, and `reducePaneChat` keeps its JSDoc and is exported as `(state, event, now?) => withTurnStart(state, foldPaneChat(state, event, now), now)`. `withTurnStart(previous, next, now)` computes `turnStartedAt = !next.isLoading ? null : !previous.isLoading ? (now ?? null) : next.turnStartedAt`, and returns `next` itself when that equals `next.turnStartedAt`, else `{ ...next, turnStartedAt }`. An event that changes nothing still returns the same state object. Every place that sets `isLoading` (`pane-chat.ts:402, 513, 766, 773, 774, 817, 826`) keeps working unchanged; `PaneConversationReset` spreads `emptyPaneChatState` and so gives `null`.
- The `reducePaneChat` JSDoc adds: "`PaneToolCallUpdated` also sets `inputBytes`. `now` also sets `turnStartedAt` when `isLoading` turns true; without it `turnStartedAt` stays null."
- The state restored from a stored transcript has `isLoading: false`, so `turnStartedAt: null`.

### `src/shared/ipc/rpc.ts`

`PROTOCOL_VERSION` becomes `'0.0.38'`, because `PaneChatState` (returned by `getPaneChat`) and `PaneToolCallUpdated` change shape.

### `plugins/dia-claude-code/reducer.ts`

```ts
const INPUT_PROGRESS_STEP_BYTES = 256
```

- The `toolCallsByBlockIndex` entry becomes `{ id, name, bytes }`, with `bytes: 0` at `content_block_start`.
- `input_json_delta` adds `Buffer.byteLength(delta.partial_json, 'utf8')` to the entry's `bytes`. When `Math.floor(bytes / INPUT_PROGRESS_STEP_BYTES)` grew, it returns `[ToolCallUpdated.make({ toolCallId: entry.id, inputBytes: entry.bytes })]`; otherwise `[]`. The first report is therefore at least 256, never 0.
- At `result`, `flushPendingToolCalls` completes a call still in `toolCallsByBlockIndex` with `isError: true` and output `INPUT_NOT_FINISHED` (`'The turn ended before this call's input finished streaming.'`); other pending calls complete as today.
- The reducer JSDoc gains two sentences: "While a tool call's input streams, `ToolCallUpdated` reports `inputBytes` each time it crosses a multiple of 256. A call whose input is still streaming when the turn's `result` arrives completes as an error."

### `plugins/dia-chat/tool-call-label.tsx`

```ts
/**
 * The size of a streaming tool input as dia shows it: `999 B` under 1,000 bytes, `10.7 KB`
 * (decimal kilobytes, one decimal) under 999,950, else `1.2 MB` (decimal megabytes, one decimal).
 */
export function formatInputSize(bytes: number): string
```

`formatInputSize` returns `${bytes} B` for `bytes < 1_000`, `${(bytes / 1_000).toFixed(1)} KB` for `bytes < 999_950` (so no value reads `1000.0 KB`), else `${(bytes / 1_000_000).toFixed(1)} MB`.

`ToolCallLabel` shows, in the muted span after the name, the input summary as today. When `part.state === 'running'`, `part.input === undefined` and `part.inputBytes !== undefined`, it shows `receiving input, ${formatInputSize(part.inputBytes)}` instead. Once the parsed input arrives (`input` set at `content_block_stop`, `reducer.ts:673`), the size is no longer shown, also for a tool with no summary key (`TodoWrite`).

### `plugins/dia-chat/turn-progress.ts`

`toolCallProgress` adds `part.inputBytes ?? null`. The JSDoc of `turnProgressSignature` adds "a new `inputBytes` on any running tool call".

### `plugins/dia-chat/use-elapsed-clock.ts` and `pane.tsx`

```ts
/**
 * … `elapsedMs` is the time since `startedAtMs` (epoch milliseconds) while `running` is true;
 * when `startedAtMs` is null, the time since `running` last became true. 0 while `running` is
 * false. A `startedAtMs` in the future counts as now. `idleMs` counts from the later of the mount
 * and the last `activitySignature` change.
 */
export function useElapsedClock(
  running: boolean,
  activitySignature: string,
  startedAtMs: number | null = null
): ClockReading
```

- `setRunning(running, startedAtMs)` sets `turnStartMs` to `performance.now() - Math.max(0, Date.now() - startedAtMs)` when `startedAtMs` is a number (the Host and the renderer stamp with their own clocks, `projection.ts:221` and `pane-chat-atoms.ts:119`, and a clock can step back), else to `performance.now()`. The `Date.now()` read carries the same `@effect-diagnostics-next-line globalDate:off` suppression and reason as the existing `nowMs` reads (`use-elapsed-clock.ts:21, 30`).
- The effect that calls `setRunning` depends on `[clock, running, startedAtMs]`.
- `idleMs` still counts from the mount, so after a remount the stall cue can appear at most 30 s after the mount.
- `pane.tsx` passes `chat.turnStartedAt`. The subagent clocks pass nothing and behave as today.

### Logging

No logging is added. The reducer, `reducePaneChat`, `formatInputSize` and the label are pure functions, not Effect code. The session already logs the tool calls it settles at the process end (`plugins/dia-claude-code/session.ts:643-650`).

## Design rationale

**Report bytes, not tokens.** No token count exists mid-block (Evidence). Bytes of the streamed JSON are monotonic and known on each delta. UTF-8 bytes rather than `partial_json.length` (UTF-16 code units), so the unit the user reads (`KB`) is what it says.

**Step of 256 bytes, counted in the reducer.** The reducer has no clock, and adding one for a time throttle would move the decision into `session.ts`. A byte step keeps the reducer pure and bounds events to one per 256 bytes: the Sonnet probe gives 42 events over 31.9 s, one every 0.76 s, well under the 30 s stall threshold. `AssistantTextDelta` is already sent per delta, so this is fewer events than text streaming.

**Show the size in `ToolCallLabel`, only before the input arrives.** The tool row and the running summary render a running call through `ToolCallLabel`, so one change covers every place a streaming call is named. Conditioning on `input === undefined` ties the size to the streaming phase itself, whatever the tool's input keys are.

**`turnStartedAt` in `PaneChatState`, set by one rule in `reducePaneChat`.** The Host's projection (`plugins/dia-run-events/projection.ts:218-221`) and the renderer's atom (`pane-chat-atoms.ts:121`) both fold with a `now` from `Clock`, so the value survives a remount and a window reload. Deriving it from the `isLoading` transition, in one place, keeps it consistent with `isLoading`.

**`startedAtMs: number | null` on `useElapsedClock`.** The pane's turn clock needs it; the two subagent clocks only read `nowMs`. The argument names a time, not a caller, and takes the state's `null` as it is.

**One `InputBytes` schema.** The three structs that carry the count share one definition in `agent-event.ts`, which `contract.ts` and `pane-chat.ts` already import.

## Rejected alternatives

**Time-throttled progress in `session.ts`.** Would give a steady rate for slow inputs, but splits the progress logic across two modules and needs a timer per open tool call.

**A new `ToolInputProgress` event.** `ToolCallUpdated` already means "news about a tool call it already reported"; a second event type would duplicate its routing in `live-run.ts` and the pane fold.

**Keeping the turn start in renderer memory.** No protocol change, but a window reload still restarts the timer; the user chose `PaneChatState`.

**`inputBytes` on `ToolCallPart` only.** `updatedCall` is generic over `SubagentToolCallPart` (`pane-chat.ts:559`), so the field outside `toolCallFields` would need a type guard there; the JSDoc states that subagent steps never carry it instead.

## Test plan

| Criterion | Test |
| --- | --- |
| 1 | `reducer.test.ts`: deltas totalling 255 bytes emit nothing; the delta that reaches 256 emits `inputBytes: 256`; one that jumps from 300 to 900 emits once with `inputBytes: 900`; a multi-byte character counts its UTF-8 bytes; a subagent's stream emits nothing |
| 2 | `pane-chat.test.ts`: `PaneToolCallUpdated { inputBytes }` sets it on a running call and is ignored on a done call; `tool-call-label.test.tsx` (new, `// @vitest-environment jsdom` as in `subagent-card.test.tsx`): `formatInputSize` boundaries (999 → `999 B`, 1,000 → `1.0 KB`, 10,977 → `11.0 KB`, 999,949 → `999.9 KB`, 999,950 → `1.0 MB`, 1,250,000 → `1.3 MB`) and the label: size shown with no input, summary shown once input arrives, name only for a running call with `input: {}` and `inputBytes` |
| 3 | `turn-progress.test.ts`: the signature changes when `inputBytes` changes; app: no stall actions during the Sonnet 2000-line `Write` |
| 4 | `pane-chat.test.ts`: `turnStartedAt` set to `now` on `PaneUserMessagesSent`; kept on a second `PaneUserMessagesSent` during the turn and on later events; null after the turn ends, after a reset, and when the fold has no `now`; set when an assistant part opens a turn; `reducePaneChat` returns the same object (`toBe`) for a `PaneToolCallUpdated` of an unknown call. `use-elapsed-clock.test.ts` (new, `renderHook`, fake timers, `vi.setSystemTime`): `elapsedMs` counts from a past `startedAtMs`, is 0 for a future one, and counts from the mount when it is null. App: the activity line's time before the first step, before and after reselecting the tab |
| 5 | `reducer.test.ts`: `Write` started, deltas, then `result` → `ToolCallCompleted` with `isError: true` and the `INPUT_NOT_FINISHED` output; a call whose input finished and that got no result still completes with `isError: false` |

## Refinement record

### Round 1

**Applied**
- *Correctness (blocker)* — the size condition used "no summarisable input", so `TodoWrite` (no summary key) would read `receiving input` for its whole run. Now conditioned on `part.input === undefined`; test added.
- *Correctness* — the `ToolCallPart` JSDoc claimed `inputBytes` exists only on a running call; a done call keeps it. JSDoc now says to read it only while running.
- *Correctness* — the subagent card never gets a count (`reducer.ts:638`). Scope reworded; the field stays in `toolCallFields` with a JSDoc note (see Rejected alternatives).
- *Correctness / project rules* — the draft did not say how an epoch start maps onto the `performance.now()` clock, the effect deps, or the `globalDate` suppression. Added; journey step 4 notes the stall timer counts from the mount.
- *Define Errors Out of Existence* — `chat.turnStartedAt ?? undefined` converted the state's `null`. The hook now takes `number | null`.
- *Minimize Complexity* — a third per-block Map and a `TextEncoder`. Now `bytes` sits in the `toolCallsByBlockIndex` entry, counted with `Buffer.byteLength`.
- *Project rules* — `PROTOCOL_VERSION` value named (`'0.0.38'`); a Logging section states why no log is added.
- *Wording* — `formatInputSize` thresholds and rounding stated; the journey's `10.7 KB` marked mid-stream.
- *Test plan* — reset, no-`now`, second send during a turn, and 999,949 bytes added.
- *AHA* — the `inputBytes` schema repeated three times; now one `InputBytes` in `agent-event.ts`.

### Round 2

**Applied**
- *Correctness / Minimize Complexity (major)* — the "one rule after folding" did not say how the switch with early returns is wrapped, and spreading every result would replace the state object on no-op events (extra renders, `pane.tsx:574`). Now `foldPaneChat` plus `withTurnStart`, which returns `next` itself when `turnStartedAt` is unchanged; a `toBe` test added.
- *Correctness* — an epoch `startedAtMs` later than the renderer's `Date.now()` (Host and renderer clocks, or a clock stepping back) gave a negative time. Now clamped with `Math.max(0, …)`; JSDoc and a test added.
- *Test plan* — the label test is a component test, `tool-call-label.test.tsx` with jsdom; `use-elapsed-clock.test.ts` added for the clamp and the start mapping.
- *Wording* — `InputBytes` JSDoc said "at least 1"; now "positive" (the 256 step is the reducer's rule).
- *Wording* — the hook JSDoc now states that `idleMs` counts from the mount or the last activity change.

### Round 3

**Applied**
- *Correctness (major)* — the Purpose and journey said `turnStartedAt` fixes the running summary's time; that time comes from the section's first part (`pane.tsx:170-187`) and already survives a remount. Purpose, journey and the app check now name the activity line outside a section and the elapsed-label delay (`turn-activity.ts:101`).
- *Project rules (major)* — the cited reasoning entry did not exist. Added to Scope with its `docs/REASONING.md` line.
- *Project rules* — `.impeccable/design-full.md` Turn steps would go stale; added to Scope.
- *Correctness* — the `reducePaneChat` JSDoc (`pane-chat.ts:851-857`) would go stale, and `now` is optional; both stated.
- *Project rules* — the exported JSDoc stays on `reducePaneChat`; `foldPaneChat` gets none.

Verified clean: `withTurnStart` across every `isLoading` write (`pane-chat.ts:402, 513, 766, 774, 817, 826`, reset at 895); no `PaneChatState` builder outside `pane-chat.ts` skips `emptyPaneChatState`; no existing `toEqual` breaks; the `InputBytes` schema (`Schema.ts:7969`, `7710`).

Verified clean (round 2): `Buffer` in the reducer (`tsconfig.node.json` `types: ["node"]`; `plugins/dia-tools/http-server.ts:83` uses it); no import cycle from `protocol.ts` → `agent-event.ts`; `formatInputSize` boundaries.

### Implementation

- *Correctness* — the spec said an interrupted streaming call already completes as an error; it completed with `isError: false` (`reducer.ts:314, 581`). The user chose to make it an error; Scope, the reducer section and the test plan updated.
