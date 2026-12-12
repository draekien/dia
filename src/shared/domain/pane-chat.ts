import { Schema } from 'effect'
import { formatResetTime } from '../format-reset-time'
import type {
  IpcEvent,
  PaneAgentEvent,
  PaneAttentionChanged,
  PaneBackgroundTasksChanged,
  PaneCompactionFailed,
  PaneConversationCompacted,
  PaneConversationReset,
  PaneMessageQueueChanged,
  PaneModelChanged,
  PaneRewoundToCheckpoint,
  PaneSessionNotice,
  PaneSetupProgress,
  PaneSlashCommandsAvailable,
  PaneSlashCommandsWarming,
  PaneToolCallUpdated,
  PaneTurnStatusChanged,
  PaneUserMessagesSent
} from '../ipc/contract'
import {
  type AgentEvent,
  type AgentItem,
  InputBytes,
  type MessageUpdated,
  type PluginItem,
  type ReasoningUpdated,
  type ToolCallCompleted,
  type ToolCallStarted
} from './agent-event'
import { Attachment } from './attachment'
import { AttentionState, Idle, isParkedState, type PaneError, type ParkedState } from './attention'
import { BackgroundTask } from './background-task'
import { CompactionFailure } from './context-usage'
import { JsonRecord } from './json-record'
import { OutgoingMessage } from './message-queue'
import { NoticeLink } from './notice-link'
import type { ConversationMessage } from './pane'
import { RESUME_TEXT } from './parking'
import { SlashCommandInfo } from './slash-command'
import { SetupStep } from './tab-setup'

/**
 * A streamed span of assistant answer text within a turn. `itemId` names the stored conversation
 * item the span shows; absent on a part not built from one.
 */
export const TextPart = Schema.Struct({
  type: Schema.Literal('text'),
  content: Schema.String,
  itemId: Schema.optional(Schema.String),
  startedAt: Schema.optional(Schema.Number)
})
export type TextPart = typeof TextPart.Type

/**
 * A streamed span of assistant extended-thinking text, shown collapsed. `itemId` names the stored
 * conversation item the span shows; absent on a part not built from one.
 */
export const ThinkingPart = Schema.Struct({
  type: Schema.Literal('thinking'),
  content: Schema.String,
  itemId: Schema.optional(Schema.String),
  startedAt: Schema.optional(Schema.Number)
})
export type ThinkingPart = typeof ThinkingPart.Type

const toolCallFields = {
  type: Schema.Literal('tool-call'),
  toolCallId: Schema.String,
  name: Schema.String,
  state: Schema.Literals(['running', 'done']),
  input: Schema.optional(JsonRecord),
  inputBytes: Schema.optional(InputBytes),
  output: Schema.optional(Schema.String),
  isError: Schema.optional(Schema.Boolean),
  imagePaths: Schema.optional(Schema.Array(Schema.String)),
  elapsedSeconds: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
  startedAt: Schema.optional(Schema.Number),
  endedAt: Schema.optional(Schema.Number)
}

/** A tool call a subagent made. The fields mean what they mean on {@link ToolCallPart}. */
export const SubagentToolCallPart = Schema.Struct(toolCallFields)
export type SubagentToolCallPart = typeof SubagentToolCallPart.Type

/** One step of a subagent's work: its text, its thinking, or a tool call it made. Branch on `type`. */
export const SubagentStep = Schema.Union([TextPart, ThinkingPart, SubagentToolCallPart])
export type SubagentStep = typeof SubagentStep.Type

/**
 * One tool invocation in an assistant turn. `running` while in flight; `done`
 * once resolved, at which point `output`/`isError` are populated, and `imagePaths` names the image
 * files its result showed, when it showed any. `input` is set once it has
 * streamed in, which is before the call runs. `inputBytes` is how many UTF-8 bytes of the input had
 * arrived when the session last reported it while the input streamed. Read it only while `state` is
 * `running`. Subagent steps never carry it.
 * `elapsedSeconds` is how long it has run, when the session reported it, and
 * `detail` is a line about it (a subagent's progress, or why it was denied or failed).
 * `endedAt` is when it resolved, in epoch milliseconds, for a live turn.
 * `subagentSteps`, on a call that started a subagent, holds that subagent's steps in arrival
 * order; absent until the first step arrives, and on every other call.
 */
export const ToolCallPart = Schema.Struct({
  ...toolCallFields,
  subagentSteps: Schema.optional(Schema.Array(SubagentStep))
})
export type ToolCallPart = typeof ToolCallPart.Type

/**
 * The context size before (`preTokens`) and after (`postTokens`, absent when the
 * session did not report it) a context compaction, carried by its `notice`. The
 * view decides how to show the counts.
 */
export const CompactionCounts = Schema.Struct({
  preTokens: Schema.Number,
  postTokens: Schema.optional(Schema.Number)
})
export type CompactionCounts = typeof CompactionCounts.Type

/**
 * An ordered fragment of an assistant turn. Branch on `type` to render. `startedAt` is when the
 * part arrived, in epoch milliseconds; parts restored from history have none.
 */
export const MessagePart = Schema.Union([TextPart, ThinkingPart, ToolCallPart])
export type MessagePart = typeof MessagePart.Type

/** Whether `part` is a call that started a subagent: Claude Code's `Agent` tool. */
export const isSubagentCall = (part: MessagePart): part is ToolCallPart =>
  part.type === 'tool-call' && part.name === 'Agent'

/**
 * A single rendered conversation turn: a stable pane-scoped `id`, a `role`, and
 * the ordered `parts` that compose it. User turns carry a single text part;
 * assistant turns interleave thinking, text, and tool-call parts; a `notice`
 * turn is a system-generated marker (e.g. a context-compaction divider) with a
 * single text part and no conversational author; a compaction notice also carries
 * its `compaction` counts, and a plugin's notice may carry a `link` to show after its text; an `error` turn is a failed
 * turn's message (its single text part is the error message); a `plugin` turn is a plugin's
 * transcript item, with no parts, whose `id` is the item's id and whose `plugin` and `kind` pick
 * the view that draws it (both are present only on a `plugin` turn). Whether an error
 * is retryable is a property of the pane's live attention state (`Errored` is
 * recoverable, `Crashed` is terminal), not of this row. `checkpointUuid`,
 * present only on user turns the
 * pane has confirmed as rewindable, is the Agent SDK message id to pass to
 * `window.dia.rewindToCheckpoint` to restore files and conversation to that
 * point (see ADR-0018). `attachments` are the files a user turn carried; absent means none.
 * `resumeAnchorUuid`, present alongside it when a prior
 * assistant turn exists, is the branch point that rewind resumes from; absent
 * for the first turn. `rewindable` is `false` on the second and later user turns of a batch sent
 * as one turn: a rewind there would also drop the earlier turns of the batch, so the rewind
 * control is hidden for them. It is also `false` on every user turn sent before a context
 * compaction: the compacted session no longer holds those turns, so a rewind to them fails.
 */
export const PaneMessage = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(['user', 'assistant', 'notice', 'error', 'plugin']),
  parts: Schema.Array(MessagePart),
  plugin: Schema.optional(Schema.String),
  kind: Schema.optional(Schema.String),
  attachments: Schema.optional(Schema.Array(Attachment)),
  checkpointUuid: Schema.optional(Schema.String),
  resumeAnchorUuid: Schema.optional(Schema.String),
  rewindable: Schema.optional(Schema.Literal(false)),
  resumedAt: Schema.optional(Schema.Number),
  compaction: Schema.optional(CompactionCounts),
  link: Schema.optional(NoticeLink)
})
export type PaneMessage = typeof PaneMessage.Type

/**
 * The renderable state of a pane's conversation: the ordered `messages`,
 * whether a turn is currently in flight (`isLoading`), the `slashCommands`
 * available in the pane's live session (for the `/` command popover; empty
 * until the session reports them), and `warmingCommands` — true while the
 * session is still discovering that list, so the input can show a "loading
 * commands" indicator. `queued` is the pane's message queue as the Host last reported it, in send
 * order, `queueHeld` is true when that queue waits for something other than the next turn end,
 * and `queuePaused` is true while a hold keeps the queue from starting turns. `turnStatus` names the state the in-flight turn is in (retrying, compacting,
 * thinking), or is null when it has none worth naming.
 * `compactionFailure` says why the last requested compaction did not run, until the next send or
 * compaction. `backgroundTasks` is the work the agent started that runs outside its turns, empty
 * when none runs. `setup` is the latest list of setup steps the Host reported for a worktree tab
 * being created or resumed, absent until one arrives. `attention` is the pane's latest attention
 * state. `turnStartedAt` is when the in-flight turn started, in epoch milliseconds: set when
 * `isLoading` turns true, null while it is false. `isLoading` true with `turnStartedAt` null occurs
 * only when {@link reducePaneChat} ran without `now`. This is the sole contract consumers depend on — how
 * streaming deltas are assembled into it is private to {@link reducePaneChat}.
 */
export const PaneChatState = Schema.Struct({
  messages: Schema.Array(PaneMessage),
  isLoading: Schema.Boolean,
  turnStartedAt: Schema.NullOr(Schema.Number),
  slashCommands: Schema.Array(SlashCommandInfo),
  warmingCommands: Schema.Boolean,
  queued: Schema.Array(OutgoingMessage),
  queueHeld: Schema.Boolean,
  queuePaused: Schema.Boolean,
  turnStatus: Schema.NullOr(Schema.String),
  compactionFailure: Schema.NullOr(CompactionFailure),
  backgroundTasks: Schema.Array(BackgroundTask),
  setup: Schema.optional(Schema.Array(SetupStep)),
  attention: AttentionState
})
export type PaneChatState = typeof PaneChatState.Type

/**
 * A pane's chat state as the Host holds it: `state` after the pane's events numbered 1 to `seq`
 * (the `EventHub` sequence numbers), on top of the transcript the pane was seeded from. Fold only
 * events with a higher `seq` onto it.
 */
export const PaneChatSnapshot = Schema.Struct({
  state: PaneChatState,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
})
export type PaneChatSnapshot = typeof PaneChatSnapshot.Type

/**
 * The subset of `IpcEvent`s that drive a pane's conversation state. Feed each
 * to {@link reducePaneChat}; other IPC events (layout, permission, question)
 * are handled elsewhere.
 */
export type PaneStreamEvent =
  | PaneAgentEvent
  | PaneToolCallUpdated
  | PaneTurnStatusChanged
  | PaneSessionNotice
  | PaneSetupProgress
  | PaneBackgroundTasksChanged
  | PaneAttentionChanged
  | PaneSlashCommandsWarming
  | PaneSlashCommandsAvailable
  | PaneConversationCompacted
  | PaneCompactionFailed
  | PaneConversationReset
  | PaneRewoundToCheckpoint
  | PaneMessageQueueChanged
  | PaneUserMessagesSent
  | PaneModelChangeNotice

/**
 * A `PaneModelChanged` event with the `displayName` of its model, when the model list has it.
 * Build it where the model list is known; {@link reducePaneChat} shows the raw id without it.
 */
export type PaneModelChangeNotice = PaneModelChanged & { readonly displayName?: string }

const STREAM_EVENT_TAGS: Readonly<Record<PaneStreamEvent['_tag'], true>> = {
  PaneAgentEvent: true,
  PaneToolCallUpdated: true,
  PaneTurnStatusChanged: true,
  PaneSessionNotice: true,
  PaneSetupProgress: true,
  PaneBackgroundTasksChanged: true,
  PaneAttentionChanged: true,
  PaneSlashCommandsWarming: true,
  PaneSlashCommandsAvailable: true,
  PaneConversationCompacted: true,
  PaneCompactionFailed: true,
  PaneConversationReset: true,
  PaneRewoundToCheckpoint: true,
  PaneMessageQueueChanged: true,
  PaneUserMessagesSent: true,
  PaneModelChanged: true
}

/** Whether `event` is one {@link reducePaneChat} folds. */
export const isPaneStreamEvent = (event: IpcEvent): event is PaneStreamEvent =>
  Object.hasOwn(STREAM_EVENT_TAGS, event._tag)

/** The empty conversation state a pane starts from before history loads. */
export const emptyPaneChatState: PaneChatState = {
  messages: [],
  isLoading: false,
  turnStartedAt: null,
  slashCommands: [],
  warmingCommands: false,
  queued: [],
  queueHeld: false,
  queuePaused: false,
  turnStatus: null,
  compactionFailure: null,
  backgroundTasks: [],
  attention: Idle.make({})
}

/**
 * The prefix of a message dia sends to a run on its own (not typed by the user). The transcript
 * shows such a message, without the prefix, as a notice, which is not a rewind target.
 */
export const NOTICE_MARKER = '[dia notice]\n'

const userMessage = (itemId: string, message: ConversationMessage): PaneMessage =>
  message.content.startsWith(NOTICE_MARKER)
    ? {
        id: itemId,
        role: 'notice',
        parts: [{ type: 'text', content: message.content.slice(NOTICE_MARKER.length) }]
      }
    : typedMessage(itemId, message)

const typedMessage = (itemId: string, message: ConversationMessage): PaneMessage => ({
  id: itemId,
  role: 'user',
  parts: [{ type: 'text', content: message.content }],
  ...(message.attachments !== undefined && message.attachments.length > 0
    ? { attachments: message.attachments }
    : {}),
  ...(message.checkpointUuid !== undefined ? { checkpointUuid: message.checkpointUuid } : {}),
  ...(message.resumeAnchorUuid !== undefined ? { resumeAnchorUuid: message.resumeAnchorUuid } : {})
})

const pluginMessage = (item: {
  readonly itemId: string
  readonly plugin: string
  readonly kind: string
}): PaneMessage => ({
  id: item.itemId,
  role: 'plugin',
  parts: [],
  plugin: item.plugin,
  kind: item.kind
})

const partOfItem = (item: Exclude<AgentItem, PluginItem>): SubagentStep => {
  switch (item._tag) {
    case 'MessageItem':
      return { type: 'text', content: item.message.content, itemId: item.itemId }
    case 'ReasoningItem':
      return { type: 'thinking', content: item.text, itemId: item.itemId }
    case 'ToolCallItem':
      return {
        type: 'tool-call',
        toolCallId: item.itemId,
        name: item.toolName,
        state: 'done',
        ...(item.input !== undefined ? { input: item.input } : {}),
        ...(item.output !== undefined ? { output: item.output } : {}),
        ...(item.isError !== undefined ? { isError: item.isError } : {}),
        ...(item.imagePaths !== undefined ? { imagePaths: item.imagePaths } : {})
      }
  }
}

/**
 * The chat state of a pane with no live session, built from its stored conversation `items` in
 * position order: each user message is one user turn whose `id` is its item id, and each run of
 * assistant text, thinking and tool-call items between them is one assistant turn whose `id` is
 * its first item's id. A plugin item is a `plugin` turn of its own, so an assistant turn either
 * side of it is two assistant turns. An item with a `parentToolCallId` becomes a step of the tool-call part
 * with that id instead of a part of its own. Items still streaming or running when they were
 * stored (a Host that stopped mid-turn) are shown finished. `isLoading` is false and attention is
 * `Idle`. Use it to seed a pane's chat state; fold the pane's later events onto it with
 * {@link reducePaneChat}.
 */
export const paneChatStateFromItems = (items: ReadonlyArray<AgentItem>): PaneChatState => {
  const messages: Array<PaneMessage> = []
  for (const item of items) {
    if (item._tag === 'PluginItem') {
      messages.push(pluginMessage(item))
      continue
    }
    const { parentToolCallId } = item
    if (parentToolCallId !== undefined) {
      const at = messages.findIndex((message) => holdsItem(message, parentToolCallId))
      const owner = messages[at]
      if (owner !== undefined) {
        const step = partOfItem(item)
        messages[at] = {
          ...owner,
          parts: nestSteps(owner.parts, parentToolCallId, (steps) =>
            upsertStep(steps, item.itemId, () => step)
          )
        }
      }
      continue
    }
    if (item._tag === 'MessageItem' && item.message.role === 'user') {
      messages.push(userMessage(item.itemId, item.message))
      continue
    }
    const last = messages.at(-1)
    if (last?.role === 'assistant') {
      messages[messages.length - 1] = { ...last, parts: [...last.parts, partOfItem(item)] }
    } else {
      messages.push({ id: item.itemId, role: 'assistant', parts: [partOfItem(item)] })
    }
  }
  return { ...emptyPaneChatState, messages }
}

// @effect-diagnostics-next-line globalDate:off -- callers that pass no `now` (tests) read the wall clock; the Host and the renderer always pass one.
const wallClock = (): number => Date.now()

const appendSentMessages = (
  state: PaneChatState,
  event: PaneUserMessagesSent,
  now: number | undefined
): PaneChatState => {
  const firstId = event.messages[0]?.id
  const firstAt = state.messages.findIndex((message) => message.id === firstId)
  const before = firstAt === -1 ? state.messages : state.messages.slice(0, firstAt)
  const recorded = firstAt === -1 ? [] : state.messages.slice(firstAt)
  const last = before[lastConversationIndex(before)]
  const resumesPark =
    last !== undefined &&
    isParkNotice(last) &&
    event.messages.length === 1 &&
    event.messages[0]?.text === RESUME_TEXT
  const flags = (index: number) => ({
    ...(index > 0 ? { rewindable: false as const } : {}),
    ...(resumesPark ? { resumedAt: now ?? wallClock() } : {})
  })
  const indexById = new Map(event.messages.map((message, index) => [message.id, index]))
  const flagged = recorded.map((message) => {
    const index = indexById.get(message.id)
    return index === undefined || message.role !== 'user'
      ? message
      : { ...message, ...flags(index) }
  })
  const present = new Set(state.messages.map((message) => message.id))
  const sent = event.messages
    .map(
      (message, index): PaneMessage => ({
        ...userMessage(message.id, {
          role: 'user',
          content: message.text,
          ...(message.attachments !== undefined ? { attachments: message.attachments } : {})
        }),
        ...flags(index)
      })
    )
    .filter((message) => !present.has(message.id))
  return {
    ...state,
    messages: [...resolveParkNotice(before), ...flagged, ...sent],
    isLoading: true,
    turnStatus: null
  }
}

const lastMessage = (state: PaneChatState): PaneMessage | undefined => state.messages.at(-1)

const lastConversationIndex = (messages: ReadonlyArray<PaneMessage>): number => {
  let index = messages.length - 1
  while (index >= 0 && messages[index]?.role === 'plugin') index--
  return index
}

/**
 * The last of `messages` that is not a plugin item: the message a turn's progress, the running
 * turn and the park notice are read from. `undefined` when every message is a plugin item.
 */
export const lastConversationMessage = (
  messages: ReadonlyArray<PaneMessage>
): PaneMessage | undefined => messages[lastConversationIndex(messages)]

/**
 * The text of the most recent user turn, or `undefined` when the pane has no
 * user turn yet. Used to populate a resend/retry action after an error. After a
 * batch sent as one turn, it is the text of the batch's last message.
 */
export const lastUserText = (state: PaneChatState): string | undefined => {
  for (let index = state.messages.length - 1; index >= 0; index--) {
    const message = state.messages[index]
    if (message.role !== 'user') continue
    const text = message.parts.find((part) => part.type === 'text')
    return text?.type === 'text' ? text.content : undefined
  }
  return undefined
}

const errorMessage = (state: PaneChatState, error: PaneError): PaneMessage => ({
  id: `${state.messages.length}:error`,
  role: 'error',
  parts: [{ type: 'text', content: error.message }]
})

const startedAt = (now: number | undefined) => (now === undefined ? {} : { startedAt: now })

const partItemId = (part: MessagePart): string | undefined =>
  part.type === 'tool-call' ? part.toolCallId : part.itemId

const holdsItem = (message: PaneMessage, itemId: string): boolean =>
  message.parts.some((part) => partItemId(part) === itemId)

const withItemMessage = (
  state: PaneChatState,
  itemId: string,
  update: (parts: ReadonlyArray<MessagePart>) => ReadonlyArray<MessagePart>
): PaneChatState | undefined => {
  const index = state.messages.findIndex((message) => holdsItem(message, itemId))
  if (index === -1) return undefined
  return {
    ...state,
    messages: state.messages.map((message, at) =>
      at === index ? { ...message, parts: update(message.parts) } : message
    )
  }
}

const nestSteps = (
  parts: ReadonlyArray<MessagePart>,
  parentToolCallId: string,
  update: (steps: ReadonlyArray<SubagentStep>) => ReadonlyArray<SubagentStep>
): ReadonlyArray<MessagePart> =>
  parts.map((part) =>
    part.type === 'tool-call' && part.toolCallId === parentToolCallId
      ? { ...part, subagentSteps: update(part.subagentSteps ?? []) }
      : part
  )

const withSubagentSteps = (
  state: PaneChatState,
  parentToolCallId: string,
  update: (steps: ReadonlyArray<SubagentStep>) => ReadonlyArray<SubagentStep>
): PaneChatState =>
  withItemMessage(state, parentToolCallId, (parts) => nestSteps(parts, parentToolCallId, update)) ??
  state

const upsertStep = (
  steps: ReadonlyArray<SubagentStep>,
  itemId: string,
  next: (existing: SubagentStep | undefined) => SubagentStep
): ReadonlyArray<SubagentStep> => {
  const at = steps.findIndex((step) => partItemId(step) === itemId)
  return at === -1
    ? [...steps, next(undefined)]
    : steps.map((step, index) => (index === at ? next(step) : step))
}

const stepOwner = (state: PaneChatState, stepId: string): string | undefined => {
  for (const message of state.messages) {
    for (const part of message.parts) {
      if (
        part.type === 'tool-call' &&
        part.subagentSteps?.some((step) => partItemId(step) === stepId)
      ) {
        return part.toolCallId
      }
    }
  }
  return undefined
}

const appendAssistantPart = (
  state: PaneChatState,
  itemId: string,
  part: MessagePart,
  opensTurn: boolean
): PaneChatState => {
  const last = lastMessage(state)
  if (last?.role === 'assistant') {
    return {
      ...state,
      messages: [...state.messages.slice(0, -1), { ...last, parts: [...last.parts, part] }]
    }
  }
  return {
    ...state,
    messages: [...state.messages, { id: itemId, role: 'assistant', parts: [part] }],
    isLoading: opensTurn || state.isLoading
  }
}

const foldStreamedText = (
  state: PaneChatState,
  type: 'text' | 'thinking',
  itemId: string,
  content: string,
  streaming: boolean,
  now: number | undefined
): PaneChatState =>
  withItemMessage(state, itemId, (parts) =>
    parts.map((part) =>
      part.type !== 'tool-call' && part.itemId === itemId ? { ...part, content } : part
    )
  ) ?? appendAssistantPart(state, itemId, { type, content, itemId, ...startedAt(now) }, streaming)

const foldUserMessage = (
  state: PaneChatState,
  itemId: string,
  message: ConversationMessage
): PaneChatState => {
  const at = state.messages.findIndex((existing) => existing.id === itemId)
  if (at === -1) return { ...state, messages: [...state.messages, userMessage(itemId, message)] }
  return {
    ...state,
    messages: state.messages.map((existing, index) =>
      index === at ? { ...existing, ...userMessage(itemId, message) } : existing
    )
  }
}

const completedCall = <Call extends SubagentToolCallPart>(
  call: Call,
  event: ToolCallCompleted,
  now: number | undefined
): Call => ({
  ...call,
  state: 'done',
  input: event.input,
  output: event.output,
  isError: event.isError,
  ...(event.imagePaths !== undefined ? { imagePaths: event.imagePaths } : {}),
  ...(now === undefined ? {} : { endedAt: now })
})

const updatedCall = <Call extends SubagentToolCallPart>(
  call: Call,
  event: PaneToolCallUpdated
): Call => ({
  ...call,
  ...(event.input !== undefined ? { input: event.input } : {}),
  ...(event.inputBytes !== undefined ? { inputBytes: event.inputBytes } : {}),
  ...(event.elapsedSeconds !== undefined ? { elapsedSeconds: event.elapsedSeconds } : {}),
  ...(event.detail !== undefined ? { detail: event.detail } : {})
})

const completeToolCall = (
  parts: ReadonlyArray<MessagePart>,
  event: ToolCallCompleted,
  now: number | undefined
): ReadonlyArray<MessagePart> =>
  parts.map((part) =>
    part.type === 'tool-call' && part.toolCallId === event.toolCallId
      ? completedCall(part, event, now)
      : part
  )

const updateToolCall = (
  parts: ReadonlyArray<MessagePart>,
  event: PaneToolCallUpdated
): ReadonlyArray<MessagePart> =>
  parts.map((part) =>
    part.type === 'tool-call' && part.toolCallId === event.toolCallId
      ? updatedCall(part, event)
      : part
  )

const isRunningCall = (part: MessagePart | SubagentStep, toolCallId: string): boolean =>
  part.type === 'tool-call' && part.toolCallId === toolCallId && part.state === 'running'

const holdsRunningCall = (state: PaneChatState, toolCallId: string): boolean =>
  state.messages.some((message) =>
    message.parts.some(
      (part) =>
        isRunningCall(part, toolCallId) ||
        (part.type === 'tool-call' &&
          (part.subagentSteps ?? []).some((step) => isRunningCall(step, toolCallId)))
    )
  )

const updateStepToolCall = (state: PaneChatState, event: PaneToolCallUpdated): PaneChatState => {
  const owner = stepOwner(state, event.toolCallId)
  if (owner === undefined) return state
  return withSubagentSteps(state, owner, (steps) =>
    steps.map((step) =>
      step.type === 'tool-call' && step.toolCallId === event.toolCallId
        ? updatedCall(step, event)
        : step
    )
  )
}

type SubagentEvent = (MessageUpdated | ReasoningUpdated | ToolCallStarted | ToolCallCompleted) & {
  readonly parentToolCallId: string
}

const isSubagentEvent = (event: AgentEvent): event is SubagentEvent =>
  'parentToolCallId' in event && event.parentToolCallId !== undefined

const runningCall = (event: ToolCallStarted | ToolCallCompleted): SubagentToolCallPart => ({
  type: 'tool-call',
  toolCallId: event.toolCallId,
  name: event.toolName,
  state: 'running'
})

const nextStep = (
  event: SubagentEvent,
  existing: SubagentStep | undefined,
  now: number | undefined
): SubagentStep => {
  switch (event._tag) {
    case 'MessageUpdated':
      return existing?.type === 'text'
        ? { ...existing, content: event.message.content }
        : { type: 'text', content: event.message.content, itemId: event.itemId, ...startedAt(now) }
    case 'ReasoningUpdated':
      return existing?.type === 'thinking'
        ? { ...existing, content: event.text }
        : { type: 'thinking', content: event.text, itemId: event.itemId, ...startedAt(now) }
    case 'ToolCallStarted':
      return existing ?? { ...runningCall(event), ...startedAt(now) }
    case 'ToolCallCompleted':
      return completedCall(
        existing?.type === 'tool-call' ? existing : runningCall(event),
        event,
        now
      )
  }
}

const subagentEventItemId = (event: SubagentEvent): string =>
  event._tag === 'MessageUpdated' || event._tag === 'ReasoningUpdated'
    ? event.itemId
    : event.toolCallId

const foldSubagentEvent = (
  state: PaneChatState,
  event: SubagentEvent,
  now: number | undefined
): PaneChatState =>
  withSubagentSteps(state, event.parentToolCallId, (steps) =>
    upsertStep(steps, subagentEventItemId(event), (existing) => nextStep(event, existing, now))
  )

const foldAgentEvent = (
  state: PaneChatState,
  event: AgentEvent,
  now: number | undefined
): PaneChatState => {
  if (isSubagentEvent(event)) return foldSubagentEvent(state, event, now)
  switch (event._tag) {
    case 'MessageUpdated':
      return event.message.role === 'user'
        ? foldUserMessage(state, event.itemId, event.message)
        : foldStreamedText(state, 'text', event.itemId, event.message.content, event.streaming, now)
    case 'ReasoningUpdated':
      return foldStreamedText(state, 'thinking', event.itemId, event.text, event.streaming, now)
    case 'ToolCallStarted':
      if (state.messages.some((message) => holdsItem(message, event.toolCallId))) return state
      return appendAssistantPart(
        state,
        event.toolCallId,
        {
          type: 'tool-call',
          toolCallId: event.toolCallId,
          name: event.toolName,
          state: 'running',
          ...startedAt(now)
        },
        false
      )
    case 'ToolCallCompleted':
      return (
        withItemMessage(state, event.toolCallId, (parts) => completeToolCall(parts, event, now)) ??
        appendAssistantPart(
          state,
          event.toolCallId,
          {
            type: 'tool-call',
            toolCallId: event.toolCallId,
            name: event.toolName,
            state: 'done',
            input: event.input,
            output: event.output,
            isError: event.isError,
            ...(event.imagePaths !== undefined ? { imagePaths: event.imagePaths } : {}),
            ...(now === undefined ? {} : { endedAt: now })
          },
          false
        )
      )
    case 'PluginItemAdded':
      if (state.messages.some((message) => message.id === event.itemId)) return state
      return { ...state, messages: [...state.messages, pluginMessage(event)] }
    default:
      return state
  }
}

const isTurnOver = (attention: AttentionState): boolean =>
  attention._tag === 'Completed' || attention._tag === 'Errored' || attention._tag === 'Crashed'

const PARKED_SUFFIX = ':parked'
const RESUMED_SUFFIX = ':resumed'

/** Whether `message` is the transcript notice that says the agent is parked. */
export const isParkNotice = (message: PaneMessage): boolean => message.id.endsWith(PARKED_SUFFIX)

const NOTICE_SENTENCE_BREAK = '. '

const parkNoticeText = (attention: ParkedState, nowMs: number): string => {
  switch (attention._tag) {
    case 'ParkedToResume':
      return `Usage limit reached${NOTICE_SENTENCE_BREAK}dia resumes at ${formatResetTime(attention.resumesAt, nowMs)}`
    case 'ParkedUntilReset':
      return `Usage limit reached${NOTICE_SENTENCE_BREAK}You can resume at ${formatResetTime(attention.resetsAt, nowMs)}`
  }
  if (attention.cause._tag === 'SignedOut') return 'Claude Code is not signed in'
  return attention.cause.resetsAt === null ? 'Usage limit reached' : 'Usage limit has reset'
}

const resolveParkNotice = (messages: ReadonlyArray<PaneMessage>): ReadonlyArray<PaneMessage> => {
  const at = lastConversationIndex(messages)
  const last = messages[at]
  if (last === undefined || !isParkNotice(last)) return messages
  const text = last.parts.find((part) => part.type === 'text')?.content ?? ''
  const resolved: PaneMessage = {
    ...last,
    id: `${last.id.slice(0, -PARKED_SUFFIX.length)}${RESUMED_SUFFIX}`,
    parts: [{ type: 'text', content: text.split(NOTICE_SENTENCE_BREAK)[0] ?? text }]
  }
  return [...messages.slice(0, at), resolved, ...messages.slice(at + 1)]
}

const parkedMessage = (
  state: PaneChatState,
  attention: ParkedState,
  now: number | undefined
): PaneChatState => {
  const at = lastConversationIndex(state.messages)
  const last = state.messages[at]
  const kept =
    last !== undefined && isParkNotice(last)
      ? [...state.messages.slice(0, at), ...state.messages.slice(at + 1)]
      : state.messages
  const notice: PaneMessage = {
    id: `${kept.length}${PARKED_SUFFIX}`,
    role: 'notice',
    parts: [{ type: 'text', content: parkNoticeText(attention, now ?? wallClock()) }]
  }
  return { ...state, messages: [...kept, notice], isLoading: false }
}

// Rewind branches the conversation just before the anchored turn, so the displayed
// transcript drops that turn and everything after it (slice ends at, not past, the anchor).
const rewindToCheckpoint = (state: PaneChatState, messageUuid: string): PaneChatState => {
  const anchor = state.messages.findIndex((message) => message.checkpointUuid === messageUuid)
  if (anchor === -1) return { ...state, isLoading: false }
  return { ...state, messages: state.messages.slice(0, anchor), isLoading: false }
}

const noticeMessage = (
  state: PaneChatState,
  content: string,
  extra: Pick<PaneMessage, 'compaction' | 'link'> = {}
): PaneChatState => ({
  ...state,
  messages: [
    ...state.messages,
    {
      id: `${state.messages.length}:notice`,
      role: 'notice',
      parts: [{ type: 'text', content }],
      ...extra
    }
  ]
})

const compactConversation = (
  state: PaneChatState,
  event: PaneConversationCompacted
): PaneChatState => {
  const compaction: CompactionCounts = {
    preTokens: event.preTokens,
    ...(event.postTokens !== undefined ? { postTokens: event.postTokens } : {})
  }
  const messages = state.messages.map((message) =>
    message.role === 'user' ? { ...message, rewindable: false as const } : message
  )
  return noticeMessage({ ...state, messages }, 'Context compacted', { compaction })
}

const foldAttention = (
  state: PaneChatState,
  attention: AttentionState,
  now: number | undefined
): PaneChatState => {
  if (attention._tag === 'Crashed' || attention._tag === 'Errored') {
    return {
      ...state,
      messages: [...state.messages, errorMessage(state, attention.error)],
      isLoading: false,
      ...(attention._tag === 'Crashed'
        ? { queued: [], queueHeld: false, queuePaused: false, backgroundTasks: [] }
        : {})
    }
  }
  if (isParkedState(attention)) return parkedMessage(state, attention, now)
  if (attention._tag === 'Idle') {
    const messages = resolveParkNotice(state.messages)
    return messages === state.messages ? state : { ...state, messages }
  }
  return isTurnOver(attention) ? { ...state, isLoading: false } : state
}

/**
 * Folds one pane stream event into conversation state. A `PaneAgentEvent` updates the conversation
 * item it names: a text or thinking update replaces that span's whole text (a streaming update
 * that opens a new assistant turn marks the pane loading); a tool-call start adds a running row
 * and its completion resolves it in place; a user message update adds the user turn, or merges
 * its checkpoint uuids and attachments into the turn already shown; an item not yet shown joins
 * the trailing assistant turn or opens one. An event with a `parentToolCallId` becomes a step of
 * the tool-call part with that id instead of a part of its own, and is dropped when no top-level
 * tool-call part has that id. A plugin item added appends a `plugin` turn unless a turn with its
 * id is already shown; the next assistant item after it opens a new assistant turn, and the park
 * notice and running turn are read from the last turn that is not a plugin item. A terminal
 * attention change ends the
 * turn — `Completed` silently, `Errored`/`Crashed` by appending an `error` turn
 * carrying the failure message so the transcript records it; every attention change replaces
 * `attention`, which a conversation reset keeps. `PaneUserMessagesSent` adds user turns, one per
 * sent message, and marks the pane loading; a message already shown keeps its place and gets the
 * batch and resume flags, and a park notice before the batch is resolved.
 * `PaneMessageQueueChanged` replaces `queued`, `queueHeld` and `queuePaused`; `Crashed` empties them.
 * `PaneSlashCommandsWarming` toggles the `warmingCommands` indicator, and
 * `PaneSlashCommandsAvailable` replaces the available command list (ending any
 * warming state); a compaction, and a model change (`Model → <name>`), append a `notice`
 * divider; a conversation reset
 * clears the transcript while keeping the available commands and the queue.
 * `PaneCompactionFailed` sets
 * `compactionFailure`, which `PaneUserMessagesSent`, `PaneConversationCompacted` and a reset clear.
 * `PaneToolCallUpdated` sets a running row's input, input size, elapsed time or detail line (a subagent step's
 * tool call included, and a background subagent's after its turn ended) and is ignored for a call
 * that is not running, `PaneSessionNotice`
 * appends a `notice` divider, `PaneSetupProgress` replaces `setup`, and `PaneTurnStatusChanged` sets `turnStatus`, which the next
 * `PaneUserMessagesSent` also clears. `PaneBackgroundTasksChanged` replaces `backgroundTasks`; a
 * crash and a rewind empty it, because both end the session's process and its tasks with it.
 * `now`, the event's arrival time in epoch milliseconds, stamps `startedAt` on each new part and
 * `endedAt` on each completed tool call, and `turnStartedAt` when `isLoading` turns true; omit it
 * and parts carry no times and `turnStartedAt` stays null.
 * `PaneRewoundToCheckpoint` truncates the transcript back to (and excluding) the
 * turn holding that uuid, ending any in-flight turn. Pure and total — drive a
 * pane's state atom by scanning the IPC stream with it.
 */
export const reducePaneChat = (
  state: PaneChatState,
  event: PaneStreamEvent,
  now?: number
): PaneChatState => withTurnStart(state, foldPaneChat(state, event, now), now)

const withTurnStart = (
  previous: PaneChatState,
  next: PaneChatState,
  now: number | undefined
): PaneChatState => {
  const turnStartedAt = turnStartOf(previous, next, now)
  return turnStartedAt === next.turnStartedAt ? next : { ...next, turnStartedAt }
}

const turnStartOf = (
  previous: PaneChatState,
  next: PaneChatState,
  now: number | undefined
): number | null => {
  if (!next.isLoading) return null
  if (!previous.isLoading) return now ?? null
  return next.turnStartedAt
}

const foldPaneChat = (
  state: PaneChatState,
  event: PaneStreamEvent,
  now: number | undefined
): PaneChatState => {
  switch (event._tag) {
    case 'PaneAgentEvent':
      return foldAgentEvent(state, event.agentEvent, now)
    case 'PaneToolCallUpdated':
      if (!holdsRunningCall(state, event.toolCallId)) return state
      return (
        withItemMessage(state, event.toolCallId, (parts) => updateToolCall(parts, event)) ??
        updateStepToolCall(state, event)
      )
    case 'PaneTurnStatusChanged':
      return { ...state, turnStatus: event.label }
    case 'PaneSessionNotice':
      return noticeMessage(state, event.text, event.link === undefined ? {} : { link: event.link })
    case 'PaneSetupProgress':
      return { ...state, setup: event.steps }
    case 'PaneAttentionChanged':
      return foldAttention({ ...state, attention: event.attention }, event.attention, now)
    case 'PaneSlashCommandsWarming':
      return { ...state, warmingCommands: event.active }
    case 'PaneSlashCommandsAvailable':
      return { ...state, slashCommands: event.commands, warmingCommands: false }
    case 'PaneConversationCompacted':
      return compactConversation({ ...state, compactionFailure: null }, event)
    case 'PaneModelChanged':
      return noticeMessage(state, `Model → ${event.displayName ?? event.model}`)
    case 'PaneConversationReset':
      return {
        ...emptyPaneChatState,
        attention: state.attention,
        slashCommands: state.slashCommands,
        queued: state.queued,
        queueHeld: state.queueHeld,
        queuePaused: state.queuePaused,
        backgroundTasks: state.backgroundTasks
      }
    case 'PaneRewoundToCheckpoint':
      return rewindToCheckpoint({ ...state, backgroundTasks: [] }, event.messageUuid)
    case 'PaneBackgroundTasksChanged':
      return { ...state, backgroundTasks: event.tasks }
    case 'PaneCompactionFailed':
      return { ...state, compactionFailure: event.failure }
    case 'PaneMessageQueueChanged':
      return { ...state, queued: event.queued, queueHeld: event.held, queuePaused: event.paused }
    case 'PaneUserMessagesSent':
      return appendSentMessages({ ...state, compactionFailure: null, setup: undefined }, event, now)
  }
}
