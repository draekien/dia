# Subagent row

**Status:** accepted · **Issue:** #286 item 1 · **Stack:** PR 3 of 3 (`feat/subagent-row`), on PR 2 (`feat/subagent-transcript-data`, `docs/designs/subagent-transcript-data.md`)

## Purpose

Show each subagent the agent starts as a card in the transcript that is always visible. Each card shows the subagent's description, type, status, tool count, time, and its latest action, failure or result. Clicking a card opens a Subagents panel in the right panel region, which shows that subagent's prompt, transcript and result. PR 2 put the data in the pane state: every `Agent` tool call's `ToolCallPart` carries the subagent's steps in `subagentSteps`.

## Scope

In scope:

- A subagent card in place of the `Agent` tool row, outside any steps section, in live and restored turns.
- A `Subagents` panel in the right panel region, with a list view and a detail view.
- The per-pane state that records which subagent the panel shows.
- Moving the transcript part renderers out of `pane.tsx` so the card and the panel can share them.
- Keeping a background subagent (`run_in_background: true`) running until the SDK reports it finished, so its card does not read `Done` while it works.

Out of scope:

- Sidebar status for a running subagent (#63 task 3, a follow-up issue).
- Nested subagents (spawn depth 2): PR 2's pane state drops their steps (`reducePaneChat` JSDoc).
- Elapsed time from the SDK's `<AgentId>-heartbeat-<n>` progress: the card's time is computed from `startedAt`.
- Sending a message to a subagent, or stopping one.

## User journey

1. The user sends a prompt. The agent starts two subagents in one turn. Two cards appear in the transcript, one per subagent, each reading `Running, <n> tools, <elapsed>` with the subagent's latest action under its title.
2. The user clicks a card. The right panel opens on `Subagents` and shows that subagent: its description, status, type, prompt, the steps so far, and `Result` once it finishes. The card is highlighted while the panel shows it.
3. One subagent fails. Its card reads `Failed, ...` and shows `Failed: <first line of its error>` over up to two lines, without the user opening anything.
4. The user opens the right panel from the header toggle and picks `Subagents` in its panel `Select`, or clicks `All subagents`. The panel lists the thread's subagents; clicking one shows it.
5. The user restarts dia and reopens the thread. The cards and the panel show the same subagents, steps and results; times are left out where the stored items carry none.

## Interface

### `plugins/dia-claude-code/reducer.ts` and `session.ts`

The app run found that the model often starts subagents with `run_in_background: true`. The `Agent` tool result for such a call arrives at once and holds only launch metadata (`Async agent launched successfully. …`); the subagent's result arrives later in a `system` / `task_notification` message whose `tool_use_id` names the `Agent` call. The SDK documents this on `SDKTaskNotificationMessage.resource_links`: "A backgrounded task's tool_result is the placeholder text and its real result arrives as this notification".

- A non-error tool result for a top-level `Agent` call whose input has `run_in_background: true` does not complete the call. The reducer keeps it pending.
- The turn-end flush (`result`) skips that call and every pending call whose `parentToolCallId` is that call.
- A `task_notification` whose `tool_use_id` names that call completes its subagent's pending steps with blank output, then completes the call with `output: summary` and `isError: status !== 'completed'`. A `stopped` subagent therefore reads as `Failed`; telling `Stopped` apart needs a stored field and is left out.
- `SessionEventReducer.end()` completes every call still pending as an error (`Claude Code ended before this call finished.`). The session calls it when the event stream ends, because the Claude Code process's background tasks end with it.
- A `conversation_reset` completes every pending call before its `ConversationReset`, so a later `task_notification` for a call from the cleared conversation adds no card to the new one.
- `reducePaneChat` applies a `PaneToolCallUpdated` while the call it names (or a subagent step it names) is `running`, instead of while the pane `isLoading`. A background subagent's step input, elapsed time and progress detail then keep arriving after its turn ended; an update for a completed call is still ignored.

### `src/shared/domain/pane-chat.ts`

```ts
/** Whether `part` is a call that started a subagent: Claude Code's `Agent` tool. */
export const isSubagentCall = (part: MessagePart): part is ToolCallPart =>
  part.type === 'tool-call' && part.name === 'Agent'
```

Re-exported from `src/renderer/src/plugin-api.ts`, with `type SubagentStep` and `type SubagentToolCallPart`. `@anthropic-ai/claude-agent-sdk` 0.3.311 `sdk-tools.d.ts` declares the subagent tool's input as `AgentInput` and declares no `Task` tool, so only `Agent` is matched.

### `src/renderer/src/lib/turn-steps.ts`

```ts
/** One block of an assistant turn as the transcript lays it out: visible text, a section, or a call that started a subagent. */
export type TurnBlock = TextPart | StepsSection | ToolCallPart

/**
 * The section that shows a running turn's activity among `blocks`: the last section, unless a
 * subagent call follows it, in which case the activity shows under the turn instead.
 */
export const liveSection = (blocks: ReadonlyArray<TurnBlock>): StepsSection | undefined
```

- `isStep` becomes `(part): part is StepPart => part.type !== 'text' && !isSubagentCall(part)`.
- `groupSteps` tests `isSubagentCall(part)` first: it ends the current run and pushes the call as its own block.
- `hasSteps` is deleted: `liveSection` replaces its one caller in `pane.tsx`.
- `StepPart`, `StepsSection` and `sectionDurationMs` do not change.
- `liveSection` is re-exported from `plugin-api.ts` next to `turnBlocks`.

### `plugins/dia-chat/tool-call-label.tsx` (new, moved from `pane.tsx`)

`dirName`, `toolInputSummary`, `formatToolOutput` and `ToolCallLabel` move here unchanged, each exported with a JSDoc. `pane.test.tsx` imports `dirName` from this module. `subagent-card.tsx` imports `ToolCallLabel` from this module.

### `plugins/dia-chat/transcript-parts.tsx` (new, moved from `pane.tsx`)

`ToolCallRow`, `ThinkingDisclosure` and `PartView` move here unchanged, each exported with a JSDoc. The private `toolCallStatus` moves with `ToolCallRow`; `summaryFocus` stays imported from `./steps-section`. This module imports `SubagentCard`; `subagent-card.tsx` does not import this module. `PartView` gains one prop:

```tsx
/**
 * How a transcript shows subagent calls: `nowMs` times a running one, `shown` names the one the
 * Subagents panel shows, and `onOpen` shows one there. Leave out `onOpen` where no right panel
 * exists, as in an archived transcript.
 */
export interface SubagentCardsProps {
  readonly nowMs?: number
  readonly shown?: string
  readonly onOpen?: (toolCallId: string) => void
}

/** Renders one part of an agent turn: text as Markdown, thinking as a disclosure, a tool call as a row, a subagent call as a card. */
export function PartView(props: { readonly part: MessagePart; readonly subagents?: SubagentCardsProps }): React.ReactNode
```

`PartView` calls `subagentOf(part, subagents?.nowMs)` first and renders `SubagentCard` when it returns a subagent.

### `plugins/dia-chat/subagents.ts` (new)

The view model the card and the panel both read. Neither reads the `Agent` call's `input` or `output` directly.

```ts
/** How a subagent stands: still working, failed, or finished. */
export type SubagentStatus = 'running' | 'failed' | 'done'

/** The one line under a subagent's title. */
export type SubagentLine =
  | { readonly kind: 'action'; readonly step: SubagentToolCallPart }
  | { readonly kind: 'thinking' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly text: string }
  | { readonly kind: 'result'; readonly text: string }

/** What dia shows about one subagent. */
export interface Subagent {
  /** The id of the `Agent` call that started it. */
  readonly toolCallId: string
  /** The call's `description` input, else `Subagent`. */
  readonly description: string
  /** The call's `subagent_type` input. */
  readonly subagentType: string | undefined
  /** The call's `prompt` input. */
  readonly prompt: string | undefined
  readonly status: SubagentStatus
  /** The tool calls among its steps. */
  readonly toolCount: number
  /** How long it ran, or has run so far; `undefined` when the times are not known. */
  readonly elapsedMs: number | undefined
  readonly line: SubagentLine | undefined
  readonly steps: ReadonlyArray<SubagentStep>
  /** The text it handed back, or its error text when failed, once it is not running and the text is not blank. */
  readonly result: string | undefined
}

/** The subagent `part` started, timed against `nowMs` while it runs; `undefined` when `part` is not a subagent call. */
export const subagentOf = (part: MessagePart, nowMs: number | undefined): Subagent | undefined

/** Every subagent in `state`, in transcript order. */
export const subagentsIn = (state: PaneChatState, nowMs: number | undefined): ReadonlyArray<Subagent>

/** Whether any subagent in `state` is still running. */
export const anySubagentRunning = (state: PaneChatState): boolean

/** The facts line: `Running, 7 tools, 42s`, `Failed, 3 tools, 1m 5s`, `2 tools, 8s`, `1 tool`, `Running`. */
export const subagentFacts = (subagent: Subagent): string
```

Rules:

- `status`: `running` while `state === 'running'`; `failed` when `isError === true`; else `done`. A call the turn's end settles (the reducer's flush at `result`, `plugins/dia-claude-code/reducer.ts:518`, or the recorder's finalizer, `plugins/dia-run-events/recorder.ts:569-574`) has blank output and `isError: false`, so it reads `done` with no line.
- `elapsedMs`: `(endedAt ?? nowMs) - startedAt` when `startedAt` is known and, while running, `nowMs` is known; else `undefined`.
- `line`: while running, from the last step: a tool call gives `action`, thinking gives `thinking`, text gives `text` with its first non-blank line (`undefined` when blank); `undefined` when there is no step; when failed, `failure` with `Failed: <first non-blank line of output>`, or `Failed` when `output` is blank; when done, `result` with the first non-blank line of `output`, `undefined` when blank.
- `subagentFacts`: the status word (`Running`, `Failed`, none for `done`), then `<n> tool` or `<n> tools` when `n > 0`, then `formatElapsed(elapsedMs)` when known, joined by `, `.

### `plugins/dia-chat/hooks/use-shown-subagent.ts` (new)

```ts
/** The Subagents panel's id in the chat plugin's `PanelsSlot` list. */
export const SUBAGENTS_PANEL = { plugin: 'dia-chat', id: 'subagents' } as const

/**
 * Which subagent the Subagents panel of pane `paneId` shows, by its `Agent` call id, and the
 * actions that change it. `show(id)` records it and opens the right panel on the Subagents panel;
 * `showList()` returns the panel to the list. `shown` is `undefined` for the list.
 */
export function useShownSubagent(paneId: PaneId): {
  readonly shown: string | undefined
  readonly show: (toolCallId: string) => void
  readonly showList: () => void
}
```

The state is an `Atom.family` keyed by pane id with `Atom.keepAlive`, like `dia-pull-requests`' `shown` atom (`plugins/dia-pull-requests/atoms.ts:32-33`). It is not persisted: after a restart every right panel is closed (DESIGN.md, Right panel, Per tab). `show` logs `Effect.logDebug('Showed a subagent in the panel', { paneId, toolCallId })` and `showList` logs `Effect.logDebug('Showed the subagent list', { paneId })`, as `pull-requests-card.tsx:80-83` does.

### `src/renderer/src/lib/right-panel.ts`

```ts
/** Whether the right panel of the tab showing `paneId` is open on the panel with `id` that plugin `plugin` added. */
export function useRightPanelShows(paneId: PaneId, panel: { readonly plugin: string; readonly id: string }): boolean
```

Re-exported from `plugin-api.ts`. True when `open` and `selected` equals the panel's key. When `selected` is unset the region shows the first panel, and this returns false.

### `plugins/dia-chat/subagent-card.tsx` (new)

```tsx
/**
 * A subagent as a card: a `Bot` icon, its description and type, its facts, and its line (latest
 * action, failure or result). Pass `onOpen` to make the card a button that shows the subagent in
 * the Subagents panel; `selected` marks the card the panel shows.
 */
export function SubagentCard(props: {
  readonly subagent: Subagent
  readonly selected?: boolean
  readonly onOpen?: (toolCallId: string) => void
}): React.JSX.Element
```

Composition (shadcn `Item`, re-exported by `@dia/renderer-plugin`):

```tsx
<Item
  variant={selected ? 'muted' : 'outline'}
  size="sm"
  render={onOpen ? <button type="button" aria-current={selected || undefined} /> : undefined}
  onClick={onOpen && (() => onOpen(subagent.toolCallId))}
  className={cn('flex-nowrap items-start', onOpen && 'w-full cursor-pointer text-left hover:bg-muted/60')}
>
  <ItemMedia variant="icon"><Bot /></ItemMedia>
  <ItemContent className="min-w-0">
    <ItemTitle className="max-w-full">
      <span className="min-w-0 truncate" title={description}>{description}</span>
      {subagentType && <span className="max-w-[40%] shrink-0 truncate font-mono text-xs font-normal text-muted-foreground" title={subagentType}>{subagentType}</span>}
    </ItemTitle>
    {line}
  </ItemContent>
  <ItemActions className="shrink-0 text-xs tabular-nums text-muted-foreground">{subagentFacts(subagent)}</ItemActions>
</Item>
```

- `action`: `<div className="flex min-w-0 items-center gap-2 font-mono text-xs"><ToolCallLabel part={step} /></div>`.
- `thinking`: `<ItemDescription className="line-clamp-1 text-xs">Thinking</ItemDescription>`.
- `text` and `result`: `<ItemDescription className="line-clamp-1 text-xs">`.
- `failure`: `<ItemDescription className="text-xs text-foreground">` (two lines, `ItemDescription`'s `line-clamp-2`). Per DESIGN.md § Turn steps, a failure reads in foreground text, not red.
- The hover background matches the transcript's tool rows (`hover:bg-muted/60`, DESIGN.md § Turn steps).
- Screen readers hear the button's content in DOM order: `<description> <type> <line> <facts>`.

### `plugins/dia-chat/subagents-panel.tsx` (new)

```tsx
/** The Subagents panel body for pane `paneId`: the list of the thread's subagents, or the one `useShownSubagent` names. */
export function SubagentsPanel({ paneId }: { readonly paneId: PaneId }): React.JSX.Element
```

- **List view** (`shown` is `undefined`, or names a call no longer in the state, as after a rewind): `<n> subagents in this thread` in caption size, then a `List` with one `ListRow` per subagent: a `ListRowLink` rendered as a `<button>` that calls `show`, holding `ListRowSubject` (`ListRowName` the description) and one `ListRowFact` per compared value: the status as `Status` with `StatusMedia` (`fill` `half` while running, `full` otherwise) and `StatusName` (`Running`, `Failed`, `Done`); the tool count as a `Figure`; the time as `formatElapsed(elapsedMs)`, left empty when unknown. `ListRowDescription` is not used: it is hidden below 640px (`list.tsx:653-660`) and the right panel is at most 400px wide. `subagentFacts` stays the card's text only. Enter shows the subagent. The `List` is given `peekValue={null}`, which makes peek controlled and fixed to closed (`list.tsx:45-58`), so Space leaves the row unchanged. With none: `No subagents in this thread`.
- **Detail view:** a ghost `Button` `All subagents` with a `ChevronLeft` icon, calling `showList`; the description in medium weight; a meta row (status word, type in mono, the tool count and time right-aligned in tabular figures); a `Prompt` caption and the prompt in muted sans with line breaks kept; a hairline; a `Steps` caption and each step through `PartView`, or `No steps yet` while running and `No steps recorded` otherwise when there are none; a hairline; a caption `Failed` when `status` is `failed`, else `Result`, and `result` as Markdown once not running.
- It reads the pane through `usePaneChat(paneId)` and runs its own `useElapsedClock(anySubagentRunning(state), '')` for `nowMs`, the same clock the pane runs for its cards.

### `plugins/dia-chat/pane.tsx`

- `MessageView` and `TurnBlocksView` gain `subagents?: SubagentCardsProps` and pass it to `PartView`. The archived transcript passes none, so its cards are not buttons (an archived tab has no right panel region).
- `TurnBlocksView` renders a `tool-call` block through `PartView` before the section case, and passes `live` to `liveSection(blocks)` instead of the last section.
- `activityInSteps` becomes `liveSection(turnBlocks(runningTurn.parts)) !== undefined` (with the existing live-turn check), so the standalone activity line shows when a subagent card ends the turn.
- The pane passes `subagents = { nowMs: subagentClock.nowMs, shown: panelShows ? shown : undefined, onOpen: show }`, where `subagentClock = useElapsedClock(anySubagentRunning(chat), '')` and `panelShows = useRightPanelShows(paneId, SUBAGENTS_PANEL)`. The turn clock does not serve: it stops when the turn ends, and a background subagent keeps running after that.

### `plugins/dia-chat/renderer.ts`

```ts
yield* addEntry(ctx, PanelsSlot, { id: SUBAGENTS_PANEL.id, order: 60, title: 'Subagents', component: SubagentsPanel })
```

Order 60 puts it after `Pull request` (50), so `Changes` (40) stays the panel the region shows first.

## Success criteria

| # | Criterion | Observed in |
| --- | --- | --- |
| 1 | An `Agent` call renders as a card, never inside a steps section, in a live and in a restored turn | `turn-steps.test.ts`; `pane.test.tsx`; app screenshot |
| 2 | The card shows description, type, `Running, <n> tools, <elapsed>` and the latest action while running, and the time ticks while the subagent runs | `subagents.test.ts`; `subagent-card.test.tsx`; app screenshot |
| 3 | A failed subagent's card shows `Failed, ...` and `Failed: <first line of output>` without any click | `subagents.test.ts`; `subagent-card.test.tsx` |
| 4 | A finished card shows `<n> tools, <elapsed>` and the first line of the result | `subagents.test.ts`; app screenshot |
| 5 | Two subagents in one turn render as two cards with their own facts | `turn-steps.test.ts`; app screenshot |
| 6 | Clicking a card opens the right panel on `Subagents`, showing that subagent's prompt, steps and result; the card is highlighted while the panel shows it | `subagents-panel.test.tsx`; `subagent-card.test.tsx`; app screenshot |
| 7 | The panel without a chosen subagent, or after `All subagents`, lists the thread's subagents; `No subagents in this thread` when none; Space on a row leaves `data-peeked` unset | `subagents-panel.test.tsx` |
| 8 | A shown id missing from the state (after a rewind) shows the list | `subagents-panel.test.tsx` |
| 9 | When a subagent card ends a running turn, the activity line shows under the turn, not on an earlier section | `turn-steps.test.ts` (`liveSection`) |
| 10 | A reopened thread shows the same cards and panel content, without times | app run after restart |
| 11 | A background subagent's card reads `Running` after its turn ends, and shows the notification's summary once it finishes; the process ending settles it | `reducer.test.ts`; `session-queue.test.ts`; app screenshot |

## Docs

- `DESIGN.md` § Turn steps gains a **Subagent cards** bullet; § Right panel's "Panels from dia" gains `Subagents`.

## Design rationale

**A view model between the part and the UI.** `subagentOf` is the one place that knows `input.description`, `input.subagent_type`, the meaning of `isError`, and that `output` is the result. The card and the panel read `Subagent` only (Information Hiding), so a change in Claude Code's `Agent` input touches one function and its test. It returns `undefined` for any other part, so no caller can pass a non-subagent part to it (Define Errors Out of Existence).

**The failure line comes from `output`.** `detail` (`Failed: <summary>` from `task_notification`) is a live-only signal: `run_items` does not store it, and the PR 2 app run saw it disappear after a restart. `output` is stored, so a reopened thread shows the same failure line.

**Subagent calls are their own turn block.** A steps section is collapsed by default; a failed subagent inside it would be hidden, contradicting criterion 3. Making the call a `TurnBlock` keeps `StepsSection` and its summary unchanged.

**Part renderers move to two modules.** The card shows a tool call's label and the panel shows steps the way the transcript shows parts. Keeping those renderers in `pane.tsx` would make `pane.tsx` import the card while the card imports `pane.tsx`. The label goes in `tool-call-label.tsx` and `PartView` in `transcript-parts.tsx`, so the imports run one way: `transcript-parts.tsx` imports `subagent-card.tsx`, which imports `tool-call-label.tsx`.

**Shown state per pane, set by the card, read by the panel.** It follows the pull request rail card and panel (`plugins/dia-pull-requests/pull-requests-card.tsx:78-82`). The panel resolves the id against the current state on each render, so a stale id shows the list instead of an empty detail view.

**`useRightPanelShows` in the kernel.** The highlight must clear when the panel closes or switches to another panel. The right panel state is kernel state (`src/renderer/src/lib/right-panel.ts`); a question about it belongs there, not in a plugin that rebuilds `rightPanelKey`.

## Rejected alternatives

**An inline disclosure under the `Agent` row** (options A to C in the design session). Rejected by the user: a subagent's transcript is read in the right panel, as t3code opens a child thread instead of expanding inline (`.repos/t3code/apps/web/src/components/chat/V2LifecycleRow.tsx:424-436`).

**The status as the card's icon.** Rejected by the user: the icon identifies a subagent (`Bot`); the status is text.

**Opening the latest subagent when the panel has no choice.** Rejected by the user in favour of the list view.

## Refinement record

**Round 1 — applied**
- *Correctness* — the card had no `onClick`, and `Item` styles a button as centred text with no hover: added `onClick` and `w-full cursor-pointer text-left hover:bg-muted/60`.
- *Correctness* — `PartView`, `ToolCallLabel` and `formatToolOutput` are not exported from `pane.tsx`, and the card importing them would make an import cycle: they move to `transcript-parts.tsx`; `PartView` takes `subagents`.
- *Correctness* — `isStep` is a type predicate on `StepPart`, so `groupSteps` could not push a subagent call, and `TurnBlocksView` reads `block.parts` from every non-text block: `isStep` excludes subagent calls and `TurnBlocksView` branches on `tool-call`.
- *Correctness* — card times came from the turn clock, which stops when the turn ends: the pane runs a subagent clock. (Reverted in round 2.)
- *Correctness* — `order: 30` would make Subagents the panel every thread shows first: `order: 60`.
- *Project rule (logging)* — `show` and `showList` log through `Effect.logDebug`.
- *Define Errors Out of Existence* — `subagentOf` took any `ToolCallPart` with a documented precondition: it takes a `MessagePart` and returns `undefined` for other parts.
- *Correctness* — the stated screen-reader order did not match the DOM order: corrected.
- *Correctness* — `ToolCallLabel` needs a flex parent and cannot sit in a `<p>`: the `action` line is a flex `div`; truncation classes are given.
- *Project rule (DESIGN.md)* — the failure colour cited the One Voice Rule wrongly: cites § Turn steps.
- *Consistency* — `‹ All subagents` with a `ChevronLeft` icon drew the chevron twice: the label is `All subagents`.
- *Information Hiding* — "Neither reads `input` or `output`" was too broad: "the `Agent` call's `input` or `output`".
- *Project rule (no comments)* — member `//` comments became JSDoc.
- *Consistency* — `SubagentToolCallPart` is re-exported with `SubagentStep`.
- *Correctness* — with a section before a running subagent card, the live activity sat above the card: `liveSection` moves it under the turn.

**Round 1 — rejected**
- *Correctness* — "an interrupted `Agent` call may stay `running`". Rejected: the reducer flushes pending calls at `result` (`reducer.ts:518`) and the recorder's finalizer completes open calls (`recorder.ts:569-574`), so the call settles; the `status` rule now states how such a call reads.

**Round 1 — escalated**
- *Project rule (DESIGN.md § Record lists)* — the panel's list view is a list of comparable records, which DESIGN.md requires to use `List`; the mock the user approved drew it as `Item` cards. The draft uses `List`. Constraint: the user's approval of the mock. Settled at the gate: the user chose `List`.

**Round 2 — applied**
- *Correctness* — `transcript-parts.tsx` imported `SubagentCard` while the card imported `ToolCallLabel` from `transcript-parts.tsx`, an import cycle: `ToolCallLabel` and its helpers move to `tool-call-label.tsx`.
- *Minimize Complexity* — the pane's second clock never ticked when the turn clock did not: a call the turn's end settles is never `running` after it (round 1's rejected finding). Removed; criterion 2 reads "while the turn runs". `SubagentsPanel` keeps its own clock, because it cannot read the pane's.
- *Project rule (DESIGN.md § Record lists)* — the facts sat in `ListRowDescription`, which `list.tsx` hides below 640px: they move to one `ListRowFact`.
- *Correctness* — the description span had `shrink-0`, so it could not truncate: the description shrinks and the type is capped at 40%.
- *Consistency* — `liveSection` needed a `plugin-api.ts` re-export; `hasSteps` loses its last caller: both stated.
- *Correctness* — a failed subagent's error text was captioned `Result` in the panel: captioned `Failed`.
- *Correctness* — the `text` and `thinking` lines had no derivation rule: stated.
- *Names as Documentation* — `Subagent.type` reads as the discriminant every part carries: renamed `subagentType`.

**Round 2 — rejected**
- *Correctness* — "match the older `Task` tool name too". Rejected: `sdk-tools.d.ts` in the installed SDK declares `AgentInput` and no `Task` tool; `'Task'` in `pane-chat.test.ts:1013` is a fixture name.

**Round 3 — applied**
- *Correctness* — "Space does nothing" was false: `ListRowLink` toggles an uncontrolled peek on Space (`list.tsx:141-144`). The `List` gets `peekValue={null}`; criterion 7 tests it.
- *Correctness* — the panel clock's stated reason contradicted round 2: corrected.
- *Project rule (DESIGN.md § Record lists)* — one `ListRowFact` held three values as one string: status, tool count and time become three facts, using `Status` and `Figure` (both re-exported, `plugin-api.ts:148`, `:168`).
- *Correctness* — "move unchanged" left out `toolCallStatus` and `summaryFocus`: stated where each comes from.

Round 3 left no blocker or major finding standing; the budget of 3 rounds is spent.

**After the gate — the app run**
- *Correctness* — the app run started both subagents with `run_in_background: true`; each card read `Done` with the launch metadata as its result while the subagent kept working. The user chose to track a background subagent to completion through `task_notification` (§ `reducer.ts` and `session.ts`). This reverts round 2's removal of the pane's subagent clock, whose premise ("no card is `running` after the turn ends") no longer holds.
