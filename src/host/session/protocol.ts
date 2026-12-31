import { InputBytes } from '@shared/domain/agent-event'
import { PaneError, PermissionUpdate, Question } from '@shared/domain/attention'
import { BackgroundTask } from '@shared/domain/background-task'
import { CompactionFailure, ContextUsage, TokenUsage } from '@shared/domain/context-usage'
import { OutgoingMessage } from '@shared/domain/message-queue'
import { NoticeLink } from '@shared/domain/notice-link'
import { ConversationMessage, PermissionMode, SessionId } from '@shared/domain/pane'
import { ParkCause } from '@shared/domain/parking'
import { RewindFailureCause } from '@shared/domain/rewind'
import { SlashCommandInfo } from '@shared/domain/slash-command'
import { Schema } from 'effect'

const JsonRecord = Schema.Record(Schema.String, Schema.Unknown)

/** Emitted by a pane's agent session when the agent has produced a complete conversation message. `sourceId` is the id of the message in the provider's transcript that the text came from, when it has one. */
export const AssistantMessageReceived = Schema.TaggedStruct('AssistantMessageReceived', {
  message: ConversationMessage,
  sourceId: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session for each incremental chunk of assistant text as it streams in. */
export const AssistantTextDelta = Schema.TaggedStruct('AssistantTextDelta', {
  text: Schema.String
})
/** Emitted by a pane's agent session for each incremental chunk of the assistant's extended-thinking text as it streams in, before the answer text. */
export const AssistantThinkingDelta = Schema.TaggedStruct('AssistantThinkingDelta', {
  text: Schema.String
})
/** Emitted by a pane's agent session when the agent begins invoking a tool. `parentToolCallId`, when present, is the `Agent` tool call whose subagent made this call. */
export const ToolCallStarted = Schema.TaggedStruct('ToolCallStarted', {
  toolCallId: Schema.String,
  toolName: Schema.String,
  parentToolCallId: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session once a tool invocation has finished, including the input it was called with, the `output` it produced (flattened to text; empty when the turn ended before a result arrived), and `isError` flagging a failed/denied result. `imagePaths` names the image files the result showed; absent when it showed none. `sourceId` is the id of the provider transcript message that carried the result; absent for a call completed without a result. `parentToolCallId` as on {@link ToolCallStarted}. */
export const ToolCallCompleted = Schema.TaggedStruct('ToolCallCompleted', {
  toolCallId: Schema.String,
  toolName: Schema.String,
  input: JsonRecord,
  output: Schema.String,
  isError: Schema.Boolean,
  imagePaths: Schema.optional(Schema.Array(Schema.String)),
  sourceId: Schema.optional(Schema.String),
  parentToolCallId: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session for one complete block of text (`kind: 'text'`) or extended thinking (`kind: 'thinking'`) a subagent produced. `parentToolCallId` is the `Agent` tool call that started the subagent. A subagent's text never streams, so each block arrives once, whole. */
export const SubagentContentReceived = Schema.TaggedStruct('SubagentContentReceived', {
  parentToolCallId: Schema.String,
  kind: Schema.Literals(['text', 'thinking']),
  text: Schema.String
})
/** Emitted by a pane's agent session with news about a tool call it already reported via `ToolCallStarted`: `input` once the call's input has streamed in (before it runs), `elapsedSeconds` while it runs, and `detail` for a line to show on its row (a subagent's progress, or why it was denied or failed). `inputBytes`, while the call's input is still streaming, is how many UTF-8 bytes of it have arrived. An absent field leaves the row's value unchanged. */
export const ToolCallUpdated = Schema.TaggedStruct('ToolCallUpdated', {
  toolCallId: Schema.String,
  input: Schema.optional(JsonRecord),
  inputBytes: Schema.optional(InputBytes),
  elapsedSeconds: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session when the current turn enters a state worth naming in its activity line (retrying the API, compacting, thinking), with `label` as the text. A `label` null, emitted before the turn's next output or its end, ends that state; a label repeats only when it changed. */
export const TurnStatusChanged = Schema.TaggedStruct('TurnStatusChanged', {
  label: Schema.NullOr(Schema.String)
})
/** Emitted by a pane's agent session for an event the transcript should record as a one-line notice (a model fallback, a usage-limit warning, a message from Claude Code itself); `link`, when present, is shown after the text. */
export const SessionNotice = Schema.TaggedStruct('SessionNotice', {
  text: Schema.String,
  link: Schema.optional(NoticeLink)
})
/** Emitted by a pane's agent session when the set of work running outside its turns changes; `tasks` is the full set, empty when none runs. */
export const BackgroundTasksChanged = Schema.TaggedStruct('BackgroundTasksChanged', {
  tasks: Schema.Array(BackgroundTask)
})
/** Emitted by a pane's agent session when the agent needs the user to approve or deny a tool call. `suggestions`, when present, are the SDK's offered "always allow" rules for this call. The renderer's reply should be a `ResolvePermission` call of `dia-runs` carrying the same `requestId`. */
export const PermissionRequested = Schema.TaggedStruct('PermissionRequested', {
  requestId: Schema.String,
  toolName: Schema.String,
  input: JsonRecord,
  suggestions: Schema.optional(Schema.Array(PermissionUpdate))
})
/** Emitted by a pane's agent session when the agent calls `AskUserQuestion` and needs the user to answer. The renderer's reply should be a `ResolveQuestion` call of `dia-runs` carrying the same `requestId`. */
export const QuestionRequested = Schema.TaggedStruct('QuestionRequested', {
  requestId: Schema.String,
  questions: Schema.Array(Question)
})
/** Emitted by a pane's agent session when the agent (in `plan` mode) calls `ExitPlanMode`, carrying the proposed `plan` text. The renderer's reply should be a `ResolvePlanReview` call of `dia-runs` carrying the same `requestId`. */
export const PlanReviewRequested = Schema.TaggedStruct('PlanReviewRequested', {
  requestId: Schema.String,
  plan: Schema.String
})
/** Emitted by a pane's agent session when the pane's permission mode changed on its own (a plan was approved, so the mode held before entering plan was restored), so the Host can persist it and reflect it in the layout. User-initiated mode changes do not emit this — the Host already knows those. */
export const PermissionModeChanged = Schema.TaggedStruct('PermissionModeChanged', {
  mode: PermissionMode
})
/** Emitted by a pane's agent session when the agent's current turn has finished successfully. */
export const TurnCompleted = Schema.TaggedStruct('TurnCompleted', {})
/** Emitted by a pane's agent session when the agent's current turn has failed. */
export const TurnErrored = Schema.TaggedStruct('TurnErrored', { error: PaneError })
/** Emitted by a pane's agent session with the tokens the turn's main agent loop used, before the message that ends the turn. A turn that used no tokens emits none. */
export const TurnUsageReported = Schema.TaggedStruct('TurnUsageReported', { usage: TokenUsage })
/** Emitted by a pane's agent session in place of `TurnCompleted` or `TurnErrored` when the account refused the turn (`cause`); the agent waits instead of failing. Ends the turn. */
export const TurnParked = Schema.TaggedStruct('TurnParked', { cause: ParkCause })
/** Emitted by a pane's agent session once the Agent SDK session has started (or resumed), carrying the `sessionId` the Host persists so the pane can later be resumed. */
export const SessionStarted = Schema.TaggedStruct('SessionStarted', {
  sessionId: SessionId
})
/** Emitted by a pane's agent session when the slash-command warm-up begins (`active` true, emitted right after the session's `query()` is created, before the `supportedCommands()` result is known) and again if that warm-up fails without producing a list (`active` false, so the renderer can stop showing a warming indicator without wrongly clearing an already-known command list). A successful warm-up ends the warming state by emitting `SlashCommandsAvailable` instead. */
export const SlashCommandsWarming = Schema.TaggedStruct('SlashCommandsWarming', {
  active: Schema.Boolean
})
/** Emitted by a pane's agent session with the slash commands available in the session, so the renderer can offer them in the `/` popover. Emitted once at session start from a `query.supportedCommands()` warm-up (names plus descriptions and argument hints, so the popover is populated before the user's first turn) and again whenever a `commands_changed` message reports a mid-session change. Each list is the complete, replacement set, and receipt ends any warming state signalled by `SlashCommandsWarming`. */
export const SlashCommandsAvailable = Schema.TaggedStruct('SlashCommandsAvailable', {
  commands: Schema.Array(SlashCommandInfo)
})
/** Emitted by a pane's agent session when the agent's context was compacted (e.g. the user ran `/compact`), so the renderer can mark the boundary in the transcript. `preTokens`/`postTokens` bracket the compaction; `trigger` distinguishes a manual `/compact` from an automatic one. */
export const ConversationCompacted = Schema.TaggedStruct('ConversationCompacted', {
  trigger: Schema.Literals(['manual', 'auto']),
  preTokens: Schema.Number,
  postTokens: Schema.optional(Schema.Number)
})
/** Emitted by a pane's agent session when the session's conversation was reset to empty (e.g. the user ran `/clear`), carrying the `newSessionId` the Host must persist in place of the prior one so a later resume continues the fresh conversation rather than the cleared transcript. */
export const ConversationReset = Schema.TaggedStruct('ConversationReset', {
  newSessionId: SessionId
})
/** Emitted by a pane's agent session once per user turn, carrying the turn's `messageUuid` (the file-checkpoint id for Agent SDK `rewindFiles`) and, when a prior assistant turn exists, `resumeAnchorUuid` — the *assistant* message uuid `resumeSessionAt` must branch at to resume the conversation up to and including that reply, excluding this turn and everything after it. `resumeAnchorUuid` is absent when this is the first turn of the conversation (rewinding it means starting a fresh, unresumed session). The Host forwards this so a "rewind to here" affordance can be anchored to the turn. Emitted only when file checkpointing is enabled (the UUID comes from replayed user messages). */
export const CheckpointAvailable = Schema.TaggedStruct('CheckpointAvailable', {
  messageUuid: Schema.String,
  resumeAnchorUuid: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session after a `RewindToCheckpoint` call of `dia-runs` completes successfully, carrying the `messageUuid` that was rewound to. The pane's files and conversation are now branched at that turn; the forked session's new id arrives separately via `SessionStarted`. The Host forwards this so the renderer can truncate the displayed transcript at that turn. */
export const RewoundToCheckpoint = Schema.TaggedStruct('RewoundToCheckpoint', {
  messageUuid: Schema.String
})
/** Emitted by a pane's agent session when a `RewindToCheckpoint` call of `dia-runs` for `messageUuid` did not complete. `cause` says how far it got; `detail`, when present, is the Agent SDK's own explanation. The Host forwards this so the renderer can show the failure where the rewind was started. */
export const RewindFailed = Schema.TaggedStruct('RewindFailed', {
  messageUuid: Schema.String,
  cause: RewindFailureCause,
  detail: Schema.optional(Schema.String)
})
/** Emitted by a pane's agent session whenever its message queue changes, carrying the whole queue in send order. `held` is true when the queue waits for something other than the next turn end; `paused` is true while a hold keeps the queue from starting turns. */
export const MessageQueueChanged = Schema.TaggedStruct('MessageQueueChanged', {
  queued: Schema.Array(OutgoingMessage),
  held: Schema.Boolean,
  paused: Schema.Boolean
})
/** Emitted by a pane's agent session when it gives `messages` to the agent as one turn, in order. The renderer adds each to the transcript as a user turn; the Host clears the pane's attention. */
export const UserMessagesSent = Schema.TaggedStruct('UserMessagesSent', {
  messages: Schema.Array(OutgoingMessage)
})

/** Emitted by a pane's agent session when the turn it is about to send is the first to use `model`, before that turn's `UserMessagesSent`. The renderer marks the switch in the transcript. */
export const ModelChanged = Schema.TaggedStruct('ModelChanged', {
  model: Schema.NonEmptyString
})

/** Emitted by a pane's agent session with a new reading of how full its context window is. Each reading replaces the last; a failed read emits nothing. */
export const ContextUsageChanged = Schema.TaggedStruct('ContextUsageChanged', {
  usage: ContextUsage
})

/** Emitted by a pane's agent session when a compaction it was asked for did not run. */
export const CompactionFailed = Schema.TaggedStruct('CompactionFailed', {
  failure: CompactionFailure
})

/** The full set of events a pane's agent session may emit. Match on `_tag` to translate each into renderer events and attention transitions. */
export const OutboundMessage = Schema.Union([
  AssistantMessageReceived,
  AssistantTextDelta,
  AssistantThinkingDelta,
  ToolCallStarted,
  ToolCallCompleted,
  ToolCallUpdated,
  SubagentContentReceived,
  TurnStatusChanged,
  SessionNotice,
  BackgroundTasksChanged,
  PermissionRequested,
  QuestionRequested,
  PlanReviewRequested,
  PermissionModeChanged,
  TurnCompleted,
  TurnErrored,
  TurnParked,
  TurnUsageReported,
  SessionStarted,
  SlashCommandsWarming,
  SlashCommandsAvailable,
  ConversationCompacted,
  ConversationReset,
  CheckpointAvailable,
  RewoundToCheckpoint,
  RewindFailed,
  MessageQueueChanged,
  UserMessagesSent,
  ModelChanged,
  ContextUsageChanged,
  CompactionFailed
])
export type OutboundMessage = typeof OutboundMessage.Type
