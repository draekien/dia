# Subagent row

> Superseded in part by ADR-0114: the session rail, right panel and bottom panel are in `plugins/dia-chat`, not `src/renderer/src`, and `RailFact` is `FactLine`.

**Status:** accepted · **Issue:** #286 item 1 · **Stack:** PR 3 of 3 (`feat/subagent-row`), on PR 2 (`feat/subagent-transcript-data`, the `subagent-transcript-data` design spec (deleted, in git history))

## Purpose

Show each subagent the agent starts as a card in the transcript that is always visible. Each card shows the subagent's description, type, status, tool count, time, and its latest action, failure or result. Clicking a card opens a Subagents panel in the right panel region, which shows that subagent's result, prompt and transcript (§ Subagents panel fixes, issue #355). PR 2 put the data in the pane state: every `Agent` tool call's `ToolCallPart` carries the subagent's steps in `subagentSteps`.

## Scope

In scope:

- A subagent card in place of the `Agent` tool row, outside any steps section, in live and restored turns.
- A `Subagents` panel in the right panel region, with a list view and a detail view.
- The per-pane state that records which subagent the panel shows.
- Moving the transcript part renderers out of `pane.tsx` so the card and the panel can share them.
- Keeping a background subagent running until the SDK reports it finished, so its card does not read `Done` while it works.

Out of scope:

- Sidebar status for a running subagent (#63 task 3, a follow-up issue).
- Nested subagents (spawn depth 2): PR 2's pane state drops their steps (`reducePaneChat` JSDoc).
- Elapsed time from the SDK's `<AgentId>-heartbeat-<n>` progress: the card's time is computed from `startedAt`.
- Sending a message to a subagent, or stopping one.

## User journey

1. The user sends a prompt. The agent starts two subagents in one turn. Two cards appear in the transcript, one per subagent, each reading `Running, <n> tools, <elapsed>` with the subagent's latest action under its title.
2. The user clicks a card. The right panel opens on `Subagents` and shows that subagent: its description, status, type, the steps so far and its prompt while it runs; `Result` (or `Failed`), its prompt and its steps once it finishes. The card is highlighted while the panel shows it.
3. One subagent fails. Its card reads `Failed, ...` and shows `Failed: <first line of its error>` over up to two lines, without the user opening anything.
4. The user opens the right panel from the header toggle and picks `Subagents` in its panel `Select`, or clicks `All subagents`. The panel lists the thread's subagents; clicking one shows it.
5. The user restarts dia and reopens the thread. The cards and the panel show the same subagents, steps and results; times are left out where the stored items carry none.

## Interface

### `plugins/dia-claude-code/reducer.ts` and `session.ts`

The app run found that the model often starts subagents with `run_in_background: true`. The `Agent` tool result for such a call arrives at once and holds only launch metadata (`Async agent launched successfully. …`); the subagent's result arrives later in a `system` / `task_notification` message whose `tool_use_id` names the `Agent` call. The SDK documents this on `SDKTaskNotificationMessage.resource_links`: "A backgrounded task's tool_result is the placeholder text and its real result arrives as this notification".

- A non-error tool result for an `Agent` call whose `tool_use_result.status` is `async_launched` or `remote_launched` does not complete the call. The reducer keeps it pending. The input's `run_in_background` is not read. `tool_use_result` appears once per message, so it is not read from a message with more than one `tool_result` block.
- The turn-end flush (`result`) skips that call and every pending call below it: its subagent's steps, and the steps of subagents nested in that subagent.
- An `Agent` call at any depth is also kept pending when the `task_started` naming it has `is_backgrounded: true`. A subagent's own background launch needs this: its result carries no `tool_use_result`.
- A `task_notification` whose `tool_use_id` names that call completes the pending calls below it, except a background `Agent` call and the calls below that one, with blank output, then completes the call with `output: summary` and `isError: status !== 'completed'`. A `stopped` subagent therefore reads as `Failed`; telling `Stopped` apart needs a stored field and is left out.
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
  /** The report it handed back through `SubagentHandback`, else its output without the hand-back trailer, or its error text when failed; once it is not running and the text is not blank. */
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
- `line`: while running, from the last step: a tool call gives `action`, thinking gives `thinking`, text gives `text` with its first non-blank line (`undefined` when blank); `undefined` when there is no step; when failed, `failure` with `Failed: <first non-blank line of output>`, or `Failed` when `output` is blank; when done, `result` with the first non-blank line of `result`, `undefined` when `result` is `undefined`.
- `result`: see § Subagents panel fixes (issue #355).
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
- The list, detail and clock rules below are amended by § Subagents panel fixes (issue #355); that section wins where they differ.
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

## Subagents panel fixes (issue #355)

PR 2 of the #355 stack (`fix/subagents-panel-result-and-layout`, on `feat/right-panel-third-width`). Changes `plugins/dia-chat/subagents.ts` (the view model), `plugins/dia-chat/subagents-panel.tsx` (the panel) and the Subagents text in `.impeccable/design-full.md`. Confirmed with the user: the Prompt renders in mono.

### Behaviour

| Case | Before | After |
| --- | --- | --- |
| A subagent that handed back through `SubagentHandback`, done | Result and card line: `This agent's report was delivered to you as a message from "a7fa…" (its SubagentHandback call). Read it there; it is not repeated here.` | Result: the `message` of its last `SubagentHandback` call. Card line: that message's first non-blank line. |
| A subagent with no `SubagentHandback` step, done, output `Report text\n\nagentId: a1b2 (use SendMessage …)\n<usage>subagent_tokens: 10\ntool_uses: 1\nduration_ms: 5</usage>` | The whole output, trailer included | `Report text` |
| A failed subagent | List: dot and name in the foreground ink. Detail meta line: muted. `Failed` heading muted | Dot and `Failed` heading in Error Red (`text-destructive`), as `plugins/dia-pull-requests/pull-request-panel.tsx:153` does for a failed check |
| A settled subagent's detail | Prompt, Steps, Result | Result (or Failed), Prompt, Steps |
| A running subagent's detail | Prompt, Steps | Steps, Prompt |
| A running subagent with no steps | `No steps yet` | `StepStatusIcon status="running"` (from `@dia/renderer-plugin`, as `ToolCallRow` uses it) beside `Starting…` |
| 18 steps | all 18 | `Show 10 earlier steps`, then the last 8 |
| A prompt of 30 lines | 30 lines of muted sans, lines of ~150 characters at a 940px panel | muted mono `text-xs`, wrapped anywhere, at most `max-w-prose`, clamped to 6 lines with `Show full prompt` (then `Show less`) when the clamp hides text |
| Prompt and Result | no copy action | a ghost `icon-xs` button `Copy prompt` / `Copy result` in the section header; its icon is a check for 2 s after the text is copied |
| No subagents | one bare line | `Empty`: title `No subagents in this thread`, description `Subagents appear here when the agent uses the Agent tool.` |
| Body padding | none; text against the left border | `p-3` on the empty state, the list and the detail root, as the Pull request panel (`pull-request-panel.tsx:322`) |
| Detail tool count | plain `18 tools` | `Figure` then `tools`, as the list row; the time is its own `<span className="tabular-nums">` item after it (`SubagentElapsed`), with no comma, since the meta line is already `gap-x-3` |
| A running subagent in the panel | the whole panel, every `PartView` and the `Markdown` re-render once a second | only the time text re-renders |
| Opening a subagent | focus falls to `body` | focus moves to the detail title |
| `All subagents` | focus falls to `body` | focus returns to the row of the subagent just shown |

### `plugins/dia-chat/subagents.ts`

Interface unchanged. Rules that change:

- `result` while done: the `message` input of the last tool-call step whose `name` is `SubagentHandback`, whose `kind` input is absent or `report`, and whose `message` is a non-blank string. Without such a step: `output` with the hand-back trailer removed and the rest trimmed. The trailer is the final block of `output` that starts with a line `agentId: <id> (use SendMessage` and then holds only an optional `<usage>…</usage>` block and whitespace; a line `agentId: ` earlier in the text is report text and stays. `undefined` when the trimmed text is blank or starts with `This agent's report was delivered to you as a message from` (the pointer to a report dia did not receive). The trailer text is taken from this session's own `Agent` results: `agentId: afc9bb97796cf87c5 (use SendMessage with to: 'afc9bb97796cf87c5', summary: '<5-10 word recap>' to continue this agent)` followed by `<usage>subagent_tokens: 66370
tool_uses: 13
duration_ms: 63407</usage>`.
- `result` while failed: `output`, unchanged, whatever the steps hold.
- `steps`, `toolCount` and the running `line` are unchanged: a `SubagentHandback` call stays a step and is counted (user decision, for transparency). Its row shows the name `SubagentHandback`; its message is shown in full, verbatim, under Result.
- A settled `line` follows from `result` (unchanged rule), so the card shows the report's first line.
- JSDoc: `Subagent.result` names the hand-back message as its source.

Evidence for the `SubagentHandback` shape, from this session's own subagent transcripts (`~/.claude/projects/…/subagents/agent-a266f9fea69725a36.jsonl`): the call is `{"name":"SubagentHandback","input":{"message":"<the report>"}}`, and its tool result is `{"success":true,"message":"Report delivered to your caller."}`. The Claude binary's schema also lists `kind: "report" | "pause" | "no_report"` (unverified: read from the binary, not from an SDK type; no transcript shows a `kind`). A call whose `kind` is `pause` or `no_report` is not a report: the `result` rule skips it and takes the previous qualifying hand-back, else `output`.

Unverified: that dia receives the subagent's `SubagentHandback` `tool_use` as a step in `subagentSteps`. `docs/reasoning/2026-12-03-subagent-sdk-messages.md` records that a subagent's `tool_use` blocks are sent with `parent_tool_use_id` set; that run did not include this tool. Verify checks it in the running app (Tests table, last row). If the step does not arrive, the pointer rule above leaves Result empty instead of showing the pointer, and the hand-back content is not viewable in dia: Implement stops and puts the question back to the user.

### `plugins/dia-chat/subagents-panel.tsx`

- **Clock.** The panel runs exactly one interval. `SubagentsPanel` builds the list with `subagentsIn(state, undefined)` and collects the thread's `Agent` calls (`isSubagentCall` parts) into a map by `toolCallId`. A private `SubagentNow({ running, children })` wraps the whole panel root (list and detail), calls `useElapsedClock(running, '')` once (each call of that hook owns its own interval, `use-elapsed-clock.ts:73`) and provides `nowMs` through a private context. `running` is `anySubagentRunning(state)`; when it is false the context keeps its last reading and does not tick, and a settled subagent's time comes from `endedAt`. Its `children` element is created by `SubagentsPanel`, so a tick re-renders only the context's readers. `SubagentsPanel` passes `partOf: (toolCallId) => ToolCallPart | undefined` (from the map) to `SubagentList` and `SubagentDetail`. A private `SubagentElapsed({ part })` leaf receives `partOf(subagent.toolCallId)`, reads only the clock context and renders `formatElapsed(subagentOf(part, nowMs)?.elapsedMs)`, or nothing when that is `undefined`; the list row and the detail meta line render it.
- **Headings.** The detail title becomes an `h3` with `tabIndex={-1}`; `Section` titles become `h4`, and `Section` drops its `aria-label`.
- **Focus.** `SubagentsPanel` renders `<SubagentDetail key={subagent.toolCallId} focusTitle={…} …>`, so showing another subagent remounts it and resets its expanded prompt and steps. `focusTitle` is true only when the id came through the list's `onShow`; `SubagentDetail` then focuses its title on mount. Opening from a transcript card, or the panel remounting with a subagent already shown, leaves focus where it was. `SubagentsPanel` wraps `showList` as `onBack`: it writes `subagent.toolCallId` (the subagent being shown) to a `useRef` (it needs no render), then calls `showList()`, and passes that ref to `SubagentList`. When the list mounts with a remembered id, a layout effect in `SubagentList` focuses `listRef.current?.querySelector('[data-slot="list-row-link"][data-value="' + CSS.escape(id) + '"]')`, where `listRef` is a ref on the `List` root (`List` forwards `ref`, `src/renderer/src/components/list.tsx:203`; the link carries `data-value`, `list.tsx:496`), then clears the remembered id. A remembered id with no matching row (after a rewind) does nothing.
- **Order.** Settled: Result (or Failed), Prompt, Steps. Running: Steps, Prompt.
- **Prompt.** A private `PromptText`: `font-mono text-xs text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere] max-w-prose`, `line-clamp-6` until expanded. A `ResizeObserver` on the paragraph re-measures `scrollHeight > clientHeight` while clamped, so resizing the panel updates it; only when the clamp hides text is the toggle shown. jsdom tests stub `ResizeObserver` and both heights.
- **Steps.** With more than 8 steps and not expanded: a ghost `xs` `Show N earlier steps` button, then the last 8.
- **Copy.** A private `CopyButton({ label, text })`: ghost `icon-xs`, `aria-label` = `label`, `Copy` icon, `navigator.clipboard.writeText(text)`, then a `Check` icon for `Duration.toMillis(Duration.seconds(2))`, the timer cleared on unmount. Logs `Effect.logDebug('Copied subagent text', { label })`, or `Effect.logWarning` on a rejected write.
- **Failed.** `SubagentStatusView` adds `text-destructive` to `Status` when `status === 'failed'`; the `Failed` section heading uses `text-destructive`. In the list row only the dot is red; the name stays `text-foreground`.
- **Empty state.** The `Empty` components the Changes panel uses.
- **Clipped meta line (issue P1, root cause unverified).** Implement measures it first in the running app, as the issue states: `aside.getBoundingClientRect().right` against `innerWidth`, and the body's `scrollWidth` against `clientWidth`, then adds `min-w-0` or `overflow-hidden` on the element that overflows. The padding change alone is not the fix.

### Not changed

- Section spacing stays `py-3`, against the issue's 24px suggestion: the sibling Pull request panel uses `py-3` (`pull-request-panel.tsx:76`), so the two panels keep one rhythm.
- `Section` drops `aria-label` (issue P3, headings), unlike `pull-request-panel.tsx:76`; the Pull request panel is not changed here.
- No `memo` on steps or Markdown (issue P2's other option): the clock context re-renders only `SubagentElapsed` readers, which the "Tick re-renders the time only" test proves.
- The trailer is dropped, not shown as muted mono facts (issue P0's other option): its token count and duration repeat the tool count and time in the meta line.
- The clocks in `pane.tsx` (`:583`, `:620`) stay as they are; this PR removes the panel's clock only.

### Documentation updates

`.impeccable/design-full.md`, Right panel, Subagents: the order (Result first when settled), Prompt in muted mono clamped to 6 lines with `Show full prompt`, `Copy prompt` / `Copy result`, `Show N earlier steps` beyond 8, `Starting…` with a pulsing running dot, the `Empty` text, Error Red for a failed dot and heading, and the Result's source (the hand-back message). This replaces `No steps yet` while running and `Prompt in muted sans` (`design-full.md:314`). `docs/designs/subagent-row.md`: the `subagents.ts` `result` rule above, the Purpose sentence and User journey step 2 (Result first when settled). JSDoc of `Subagent.result` as above.

### Tests

| Criterion | Test |
| --- | --- |
| Result from `SubagentHandback` | `subagents.test.ts`: a done call whose output is the pointer text and whose steps end with a `SubagentHandback` call → `result` is its `message`; `line` is its first line |
| Last hand-back wins | two `SubagentHandback` steps → the second's `message` |
| Trailer stripped | no hand-back step, output with the `agentId:` trailer → `result` is the text above it |
| Earlier `agentId:` line kept | a report with a line `agentId: x` in the middle, plus the trailer → only the trailer is removed |
| `kind: no_report` ignored | a `SubagentHandback` step with `kind: 'no_report'` → falls back to `output` |
| Pause skipped | a `kind: 'pause'` hand-back after a `report` one → `result` is the report's message |
| Pointer without a hand-back step | no hand-back step, output is the pointer sentence plus trailer → `result` and `line` are `undefined` |
| Failed keeps its error | a failed call with a hand-back step → `result` is `output` |
| Hand-back stays a step | a done call with a `SubagentHandback` step → `steps` includes it and `toolCount` counts it |
| Order | `subagents-panel.test.tsx`: settled → role `heading` level 4 in order `Result`, `Prompt`, `Steps`; running → `Steps`, `Prompt`; the title is level 3 |
| Failed red | a failed subagent's `Status` and `Failed` heading carry `text-destructive` |
| Prompt clamp | with `scrollHeight` stubbed above `clientHeight`, `Show full prompt` shows and toggles `line-clamp-6` off |
| Show less | expanding the prompt, then `Show less` → `line-clamp-6` again |
| Steps collapse | 18 steps → `Show 10 earlier steps` and 8 step rows; clicking shows 18 |
| Copy | clicking `Copy result` calls a stubbed `navigator.clipboard.writeText` with the result |
| Copy resets | after 2 s of fake time the button's icon is `Copy` again; a rejected `writeText` leaves it `Copy` |
| Failed order | failed subagent → level-4 headings `Failed`, `Prompt`, `Steps` |
| Padding and figure | the detail root has `p-3`; its tool count renders through `Figure` |
| Starting | running with no steps → `Starting…` |
| Empty | no subagents → `No subagents in this thread` and the description |
| Focus | opening a subagent from the list focuses its title; `All subagents` after opening the second subagent focuses the second row; after opening A from the list and B through `useShownSubagent.show`, `All subagents` focuses B's row |
| Focus stays for a card | a subagent shown through `useShownSubagent.show` (as a card does) → focus does not move |
| Focus with a stale id | the remembered subagent is no longer in the thread → no focus change and no error |
| One clock | two running subagents in the list → one `setInterval` call (spied); advancing fake timers 1 s changes both rows' time text |
| Tick re-renders the time only | detail of a running subagent: advancing fake timers 1 s does not render `PartView` again (render count spied) |
| Meta line at 3 widths | verify-in-app at a narrow, default and wide window: the meta line has `scrollWidth <= clientWidth` and the `aside` right edge ≤ `innerWidth` |
| Hand-back arrives as a step | verify-in-app: a real subagent run; `getPaneChat` shows a `SubagentHandback` part in `subagentSteps`, and the detail's Result shows its message |

### Decision at the gate

`SubagentHandback` calls stay in Steps and the tool count (user: "full transparency"). The report they carry is shown in full under Result. If Verify finds that the step never reaches dia, the user is asked again.

### Refinement record

Round 1 (sonnet): 12 findings.
- Applied: pointer output leaves Result empty (major); failed `result` rule stated on its own (major); one interval through a context instead of one per leaf (major, reworked: a context clock, not a `startedAtMs` field, so the `Subagent` interface stays unchanged); running `line` reads the filtered steps (major); `key` on `SubagentDetail` (minor); focus-return mechanism through `useRef` and `list-row-link` (minor); `ResizeObserver` for the clamp (minor); `Duration` for the 2 s (minor); `kind` marked unverified and the skip rule stated (minor); `StepStatusIcon` named (minor); JSDoc and `subagent-row.md` Purpose/journey listed (minor); `Section` `aria-label` divergence stated (minor).
- Rejected: none.

Round 2 (sonnet): 8 findings.
- Applied: focus-return selector uses the link's `data-value` and clears the remembered id (major); trailer matched as the final `agentId: … (use SendMessage` block, with the real wording quoted from this session's `Agent` results instead of marked unverified (major); pointer check runs on the trimmed text (minor); `SubagentElapsed` takes the `ToolCallPart` from a map the panel builds, not `usePaneChat` (minor); `SubagentNow` placement and `running` source stated (minor); title focus only when opened from the list (minor); focus, stale-id and tick tests added (minor); heading levels named in the Order test (minor).
- Rejected: none.

Round 3 (sonnet): 8 findings.
- Applied: focus-return id written on `All subagents` from the shown subagent (major); time as its own meta item with no comma (major); `Starting…` dot, not spinner (minor); failed Before cell and list-row red scope (minor); `partOf` wiring named (minor); P2 memo and P0 facts options rejected in Not changed (minor); test rows for Show less, copy reset, failed order, pause, padding/figure and the 3-width meta check (minor); open decision states the assumption (minor).
- Rejected: none.

Gate (user): `SubagentHandback` calls stay in Steps and the tool count, for transparency; the round-1 filter on `steps`, `toolCount` and the running `line` was removed.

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
