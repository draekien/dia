import { Uuid } from '@dia/plugin'
import {
  AgentEvents,
  AttentionState,
  BackgroundTask,
  CompactionFailure,
  ContextUsage,
  InputBytes,
  JsonRecord,
  MessageQueueSnapshot,
  NoticeLink,
  OutgoingMessage,
  PermissionUpdate,
  Question,
  RewindFailureCause,
  SetupStep,
  SlashCommandInfo,
  TokenUsage
} from '@dia-plugin/dia-agent-adapters/session'
import { Schema } from 'effect'

const { AgentEvent } = AgentEvents

/**
 * Event pushed to the renderer with one stored event of pane `paneId`'s conversation: a message
 * or extended-thinking span created, grown or finalised (each update carries the whole text so
 * far, at most one per 50 ms while it streams), a tool call started or completed, or a lifecycle
 * event. Fold it into the pane's chat state by item id.
 */
export const PaneAgentEvent = Schema.TaggedStruct('PaneAgentEvent', {
  paneId: Uuid,
  agentEvent: AgentEvent
})
export type PaneAgentEvent = typeof PaneAgentEvent.Type

/**
 * Event pushed to the renderer with news about tool call `toolCallId` in pane
 * `paneId`: `input` once it has streamed in (before the call runs), `elapsedSeconds` while it runs, and `detail` for a line to show on
 * its row (a subagent's progress, or why it was denied or failed). `inputBytes`,
 * while the call's input is still streaming, is how many UTF-8 bytes of it have
 * arrived. An absent field leaves the row's value unchanged.
 */
export const PaneToolCallUpdated = Schema.TaggedStruct('PaneToolCallUpdated', {
  paneId: Uuid,
  toolCallId: Schema.String,
  input: Schema.optional(JsonRecord),
  inputBytes: Schema.optional(InputBytes),
  elapsedSeconds: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String)
})
export type PaneToolCallUpdated = typeof PaneToolCallUpdated.Type

/**
 * Event pushed to the renderer when the current turn in pane `paneId` enters a
 * state its activity line should name (retrying the API, compacting, thinking),
 * with `label` as the text. `label` null ends the state, and arrives before the
 * turn's next output or its end.
 */
export const PaneTurnStatusChanged = Schema.TaggedStruct('PaneTurnStatusChanged', {
  paneId: Uuid,
  label: Schema.NullOr(Schema.String)
})
export type PaneTurnStatusChanged = typeof PaneTurnStatusChanged.Type

/**
 * Event pushed to the renderer with a one-line `text` the transcript of pane
 * `paneId` should record as a notice (a model fallback, a usage-limit warning,
 * a message from Claude Code itself).
 */
export const PaneSessionNotice = Schema.TaggedStruct('PaneSessionNotice', {
  paneId: Uuid,
  text: Schema.String,
  link: Schema.optional(NoticeLink)
})
export type PaneSessionNotice = typeof PaneSessionNotice.Type

/**
 * Event pushed to the renderer while worktree tab `paneId` is being created or resumed, and when
 * one of its setup steps changes afterwards. `steps` is the whole list, in order; replace any
 * earlier list with it.
 */
export const PaneSetupProgress = Schema.TaggedStruct('PaneSetupProgress', {
  paneId: Uuid,
  steps: Schema.Array(SetupStep)
})
export type PaneSetupProgress = typeof PaneSetupProgress.Type

/**
 * Event pushed to the renderer when the set of work running outside the turns of pane `paneId`
 * changes. `tasks` is the full set, in the order the session reported it, and is empty when none
 * runs.
 */
export const PaneBackgroundTasksChanged = Schema.TaggedStruct('PaneBackgroundTasksChanged', {
  paneId: Uuid,
  tasks: Schema.Array(BackgroundTask)
})
export type PaneBackgroundTasksChanged = typeof PaneBackgroundTasksChanged.Type

/**
 * Event pushed to the renderer when the agent in pane `paneId` wants to run
 * tool `toolName` with the given `input` and is blocked awaiting approval.
 * `suggestions`, when present, are the SDK's offered "always allow" rules the
 * renderer may echo back. Renderer should prompt the user and reply with a
 * `ResolvePermission` call of `dia-runs` carrying the same `requestId`.
 */
export const PanePermissionRequested = Schema.TaggedStruct('PanePermissionRequested', {
  paneId: Uuid,
  requestId: Schema.String,
  toolName: Schema.String,
  input: JsonRecord,
  suggestions: Schema.optional(Schema.Array(PermissionUpdate))
})
export type PanePermissionRequested = typeof PanePermissionRequested.Type

/**
 * Event pushed to the renderer when the agent in pane `paneId` calls
 * `AskUserQuestion` and is blocked awaiting the user's answers. Renderer should
 * show the clarifying-question card and reply with a `ResolveQuestion` call of `dia-runs`
 * carrying the same `requestId`.
 */
export const PaneQuestionRequested = Schema.TaggedStruct('PaneQuestionRequested', {
  paneId: Uuid,
  requestId: Schema.String,
  questions: Schema.Array(Question)
})
export type PaneQuestionRequested = typeof PaneQuestionRequested.Type

/**
 * Event pushed to the renderer when the agent in pane `paneId` (running in
 * `plan` mode) calls `ExitPlanMode` to present its `plan` and is blocked
 * awaiting approval. Renderer should show the plan-review card and reply with a
 * `ResolvePlanReview` call of `dia-runs` carrying the same `requestId`.
 */
export const PanePlanReviewRequested = Schema.TaggedStruct('PanePlanReviewRequested', {
  paneId: Uuid,
  requestId: Schema.String,
  plan: Schema.String
})
export type PanePlanReviewRequested = typeof PanePlanReviewRequested.Type

/**
 * Event pushed to the renderer when pane `paneId`'s slash-command warm-up
 * begins (`active` true) or fails without producing a list (`active` false),
 * so the renderer can show a "loading commands" indicator above the input while
 * the session's command set is being discovered. A successful warm-up ends the
 * warming state via {@link PaneSlashCommandsAvailable} rather than this event.
 */
export const PaneSlashCommandsWarming = Schema.TaggedStruct('PaneSlashCommandsWarming', {
  paneId: Uuid,
  active: Schema.Boolean
})
export type PaneSlashCommandsWarming = typeof PaneSlashCommandsWarming.Type

/**
 * Event pushed to the renderer with the slash commands available in pane
 * `paneId`'s live session, so the renderer can offer them in the `/` popover.
 * Sent when the session starts (names only, empty hints) and again whenever the
 * session's command set changes (enriched with descriptions and argument
 * hints). `commands` is the complete, replacement set — the renderer should
 * replace its held list rather than merge.
 */
export const PaneSlashCommandsAvailable = Schema.TaggedStruct('PaneSlashCommandsAvailable', {
  paneId: Uuid,
  commands: Schema.Array(SlashCommandInfo)
})
export type PaneSlashCommandsAvailable = typeof PaneSlashCommandsAvailable.Type

/**
 * Event pushed to the renderer when pane `paneId`'s conversation context was
 * compacted (e.g. the user ran `/compact`), so the renderer can mark the
 * boundary in the transcript. `preTokens`/`postTokens` bracket the compaction
 * and `trigger` distinguishes a manual `/compact` from an automatic one.
 */
export const PaneConversationCompacted = Schema.TaggedStruct('PaneConversationCompacted', {
  paneId: Uuid,
  trigger: Schema.Literals(['manual', 'auto']),
  preTokens: Schema.Number,
  postTokens: Schema.optional(Schema.Number)
})
export type PaneConversationCompacted = typeof PaneConversationCompacted.Type

/**
 * Event pushed to the renderer when pane `paneId`'s conversation was reset to
 * empty (e.g. the user ran `/clear`), so the renderer can clear the pane's
 * displayed transcript. The new underlying session id is persisted in the main
 * process and is not part of this renderer-facing event.
 */
export const PaneConversationReset = Schema.TaggedStruct('PaneConversationReset', {
  paneId: Uuid
})
export type PaneConversationReset = typeof PaneConversationReset.Type

/**
 * Event pushed to the renderer after a `RewindToCheckpoint` call of `dia-runs` completes for
 * pane `paneId`, carrying the `messageUuid` that was rewound to. The renderer
 * should truncate the pane's displayed transcript at that turn (its files and
 * conversation are now branched there).
 */
export const PaneRewoundToCheckpoint = Schema.TaggedStruct('PaneRewoundToCheckpoint', {
  paneId: Uuid,
  messageUuid: Schema.String
})
export type PaneRewoundToCheckpoint = typeof PaneRewoundToCheckpoint.Type

/**
 * Event pushed to the renderer when a `RewindToCheckpoint` call of `dia-runs` for `messageUuid` in pane
 * `paneId` did not complete. The displayed transcript stays as it is; show `cause`, and `detail`
 * when present (the Agent SDK's own explanation), to the user.
 */
export const PaneRewindFailed = Schema.TaggedStruct('PaneRewindFailed', {
  paneId: Uuid,
  messageUuid: Schema.String,
  cause: RewindFailureCause,
  detail: Schema.optional(Schema.String)
})
/** A {@link PaneRewindFailed} event value. */
export type PaneRewindFailed = typeof PaneRewindFailed.Type

/**
 * Event pushed to the renderer whenever the message queue of pane `paneId`
 * changes, carrying the whole queue in send order. Replaces the queue the
 * renderer shows.
 */
export const PaneMessageQueueChanged = Schema.TaggedStruct('PaneMessageQueueChanged', {
  paneId: Uuid,
  ...MessageQueueSnapshot.fields
})
export type PaneMessageQueueChanged = typeof PaneMessageQueueChanged.Type

/**
 * Event pushed to the renderer when pane `paneId` gives `messages` to the agent
 * as one turn, in order. The renderer adds each to the transcript as a user turn.
 */
export const PaneUserMessagesSent = Schema.TaggedStruct('PaneUserMessagesSent', {
  paneId: Uuid,
  messages: Schema.Array(OutgoingMessage)
})
export type PaneUserMessagesSent = typeof PaneUserMessagesSent.Type

/**
 * Event pushed to the renderer when pane `paneId`'s next turn is the first to use `model`, before
 * that turn's `PaneUserMessagesSent`. The renderer marks the switch in the transcript.
 */
export const PaneModelChanged = Schema.TaggedStruct('PaneModelChanged', {
  paneId: Uuid,
  model: Schema.NonEmptyString
})
export type PaneModelChanged = typeof PaneModelChanged.Type

/**
 * Event pushed to the renderer with a new reading of how full pane `paneId`'s context window is.
 * `usage` replaces the reading the renderer holds.
 */
export const PaneContextUsageChanged = Schema.TaggedStruct('PaneContextUsageChanged', {
  paneId: Uuid,
  usage: ContextUsage
})
/** A {@link PaneContextUsageChanged} event. */
export type PaneContextUsageChanged = typeof PaneContextUsageChanged.Type

/**
 * Event pushed to the renderer with the tokens one turn of pane `paneId` used, when that turn
 * ends. Stored in the run's log, one per turn that used tokens.
 */
export const PaneTurnUsageReported = Schema.TaggedStruct('PaneTurnUsageReported', {
  paneId: Uuid,
  usage: TokenUsage
})
/** A {@link PaneTurnUsageReported} event. */
export type PaneTurnUsageReported = typeof PaneTurnUsageReported.Type

/**
 * Event pushed to the renderer when a compaction requested in pane `paneId` did not run. `failure`
 * says why and carries the text to show.
 */
export const PaneCompactionFailed = Schema.TaggedStruct('PaneCompactionFailed', {
  paneId: Uuid,
  failure: CompactionFailure
})
/** A {@link PaneCompactionFailed} event. */
export type PaneCompactionFailed = typeof PaneCompactionFailed.Type

/**
 * Event pushed to the renderer when the attention state of pane `paneId`
 * changes (e.g. the agent needs input or has finished working), so the
 * renderer can update attention indicators such as tab badges.
 */
export const PaneAttentionChanged = Schema.TaggedStruct('PaneAttentionChanged', {
  paneId: Uuid,
  attention: AttentionState
})
export type PaneAttentionChanged = typeof PaneAttentionChanged.Type

/**
 * Every pane event other than {@link PaneAgentEvent}: the events that carry a `paneId` and
 * describe the pane's session rather than its conversation items. The Host stores each one in the
 * pane's event stream and sends it to the renderer unchanged.
 */
export const PaneSignal = Schema.Union([
  PaneToolCallUpdated,
  PaneTurnStatusChanged,
  PaneSessionNotice,
  PaneSetupProgress,
  PaneBackgroundTasksChanged,
  PanePermissionRequested,
  PaneQuestionRequested,
  PanePlanReviewRequested,
  PaneSlashCommandsWarming,
  PaneSlashCommandsAvailable,
  PaneConversationCompacted,
  PaneConversationReset,
  PaneRewoundToCheckpoint,
  PaneRewindFailed,
  PaneMessageQueueChanged,
  PaneUserMessagesSent,
  PaneModelChanged,
  PaneContextUsageChanged,
  PaneTurnUsageReported,
  PaneCompactionFailed,
  PaneAttentionChanged
])
export type PaneSignal = typeof PaneSignal.Type

/** One event of a pane: a stored conversation item or a signal about the pane's session. */
export const PaneEvent = Schema.Union([PaneAgentEvent, ...PaneSignal.members])
export type PaneEvent = typeof PaneEvent.Type

/**
 * Any event a run's log stores: a conversation `AgentEvent`, which also updates the run's
 * items, or a {@link PaneSignal} about the run's tab, which is stored and replayed only.
 */
export const StoredEvent = Schema.Union([AgentEvent, PaneSignal])
/** A stored event; see {@link StoredEvent}. */
export type StoredEvent = typeof StoredEvent.Type

/** A stored event of run `runId` with the `sequence` its row was committed under. */
export const CommittedEvent = Schema.Struct({
  runId: Schema.String,
  sequence: Schema.Int,
  event: StoredEvent
})
/** A committed event; see {@link CommittedEvent}. */
export type CommittedEvent = typeof CommittedEvent.Type

/**
 * The pane event of a stored `event` of run `runId`: a signal as it is, and an agent event
 * wrapped as a {@link PaneAgentEvent} addressed to the run id. Read a stored event as a pane
 * event with this before folding it.
 */
export const paneEventOf = (runId: string, event: StoredEvent): PaneEvent =>
  'paneId' in event
    ? event
    : PaneAgentEvent.make({ paneId: runId, agentEvent: event }, { disableChecks: true })
