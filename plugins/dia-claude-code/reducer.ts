import type { SDKMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { ConversationMessage, SlashCommandInfo } from '@dia-plugin/dia-agent-adapters/session'
import {
  AssistantMessageReceived,
  AssistantTextDelta,
  AssistantThinkingDelta,
  BackgroundTasksChanged,
  CheckpointAvailable,
  CompactionFailed,
  ConversationCompacted,
  ConversationReset,
  type OutboundMessage,
  type ParkCause,
  SessionId,
  SessionNotice,
  SessionStarted,
  SignedOut,
  SlashCommandsAvailable,
  SubagentContentReceived,
  ToolCallCompleted,
  ToolCallStarted,
  ToolCallUpdated,
  TurnCompleted,
  TurnErrored,
  TurnParked,
  TurnStatusChanged,
  TurnUsageReported,
  UsageLimit
} from '@dia-plugin/dia-agent-adapters/session'
import { Option, Predicate, Schema } from 'effect'
import { toolResultImagePaths } from './tool-result-images'

/**
 * Converts an Agent SDK `SlashCommand` (from `supportedCommands()` or a
 * `commands_changed` message) to the `SlashCommandInfo` the renderer's `/` menu
 * reads. A command the SDK reports without `aliases` gets an empty list.
 */
export const toSlashCommandInfo = (command: SlashCommand): SlashCommandInfo => ({
  name: command.name,
  description: command.description,
  argumentHint: command.argumentHint,
  aliases: command.aliases ?? []
})

const parseToolInput = (partialJson: string): Record<string, unknown> => {
  if (!partialJson) return {}
  try {
    const parsed: unknown = JSON.parse(partialJson)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

type AssistantContentBlock = Extract<
  SDKMessage,
  { type: 'assistant' }
>['message']['content'][number]

const parented = (parentToolCallId: string | undefined) =>
  parentToolCallId === undefined ? {} : { parentToolCallId }

type UserContentBlock = Exclude<
  Extract<SDKMessage, { type: 'user' }>['message']['content'],
  string
>[number]

/** Flattens a `tool_result` block's `content` to text: text blocks verbatim, any other block as `[type]`; empty when absent. */
export const flattenToolResultContent = (
  content: string | ReadonlyArray<{ readonly type: string; readonly text?: string }> | undefined
): string => {
  if (content === undefined) return ''
  if (typeof content === 'string') return content
  return content
    .map((block) => (block.type === 'text' ? (block.text ?? '') : `[${block.type}]`))
    .join('')
}

const isImagePrompt = (content: ReadonlyArray<UserContentBlock>): boolean =>
  content.some((block) => block.type === 'image') &&
  !content.some((block) => block.type === 'tool_result')

const isBackgroundLaunch = Schema.is(
  Schema.Struct({ status: Schema.Literals(['async_launched', 'remote_launched']) })
)

type ResultMessage = Extract<SDKMessage, { type: 'result' }>
type RateLimitInfo = Extract<SDKMessage, { type: 'rate_limit_event' }>['rate_limit_info']
type RateLimitType = RateLimitInfo['rateLimitType']

const refusedByLimit = (info: RateLimitInfo): boolean =>
  info.status === 'rejected' &&
  info.overageStatus !== 'allowed' &&
  info.overageStatus !== 'allowed_warning'

const resetsAtMillis = (info: RateLimitInfo): number | null =>
  info.resetsAt === undefined ? null : Math.round(info.resetsAt * 1000)

const turnUsage = ({ usage }: ResultMessage): ReadonlyArray<OutboundMessage> => {
  const reported = TurnUsageReported.make({
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens,
      cacheWriteTokens: usage.cache_creation_input_tokens
    }
  })
  return Object.values(reported.usage).some((tokens) => tokens > 0) ? [reported] : []
}

const ERROR_RESULT_LABELS: Record<Exclude<ResultMessage['subtype'], 'success'>, string> = {
  error_during_execution: 'The turn failed',
  error_max_turns: 'Stopped at the turn limit',
  error_max_budget_usd: 'Stopped at the budget limit',
  error_max_structured_output_retries: 'Stopped after too many structured output retries'
}

const RATE_LIMIT_LABELS: Record<NonNullable<RateLimitType>, string> = {
  five_hour: '5-hour',
  seven_day: 'weekly',
  seven_day_opus: 'weekly Opus',
  seven_day_sonnet: 'weekly Sonnet',
  seven_day_overage_included: 'weekly',
  overage: 'overage'
}

const errorResultMessage = (
  subtype: keyof typeof ERROR_RESULT_LABELS,
  errors: ReadonlyArray<string>
): string =>
  errors.length > 0
    ? `${ERROR_RESULT_LABELS[subtype]}: ${errors.join('; ')}`
    : ERROR_RESULT_LABELS[subtype]

const rateLimitWarning = (type: RateLimitType): string =>
  type === undefined
    ? 'Approaching the usage limit'
    : `Approaching the ${RATE_LIMIT_LABELS[type]} usage limit`

const COMPACTING_LABEL = 'Compacting conversation'

const thinkingLabel = (tokens: number): string =>
  tokens < 1000 ? 'Thinking' : `Thinking, ~${(Math.floor(tokens / 100) / 10).toFixed(1)}k tokens`

const NOTHING_TO_COMPACT = 'Not enough messages to compact.'

const compactionFailedEvents = (error: string | undefined) => {
  const text = error !== undefined ? `Compaction failed: ${error}` : 'Compaction failed'
  return [
    SessionNotice.make({ text }),
    CompactionFailed.make({
      failure:
        error === NOTHING_TO_COMPACT
          ? { reason: 'nothingToCompact', message: error }
          : { reason: 'failed', message: text }
    })
  ]
}

const retryLabel = (retry: Extract<SDKMessage, { subtype: 'api_retry' }>): string =>
  `Retrying (attempt ${retry.attempt} of ${retry.max_retries}) in ${Math.ceil(retry.retry_delay_ms / 1000)}s, ${retry.error_status ?? 'connection error'}`

const taskProgressDetail = (task: Extract<SDKMessage, { subtype: 'task_progress' }>): string =>
  task.summary ??
  [
    task.description,
    `${task.usage.tool_uses} tools`,
    ...(task.last_tool_name !== undefined ? [`last: ${task.last_tool_name}`] : [])
  ].join(', ')

const SIGNING_IN_LABEL = 'Signing in'

const HEARTBEAT_SUFFIX = /-heartbeat-\d+$/

const NOTICE_LINE_LIMIT = 200

const MEMORY_NAMES_SHOWN = 3

const firstLine = (text: string): string | undefined =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)

const shorten = (line: string): string =>
  line.length > NOTICE_LINE_LIMIT ? `${line.slice(0, NOTICE_LINE_LIMIT - 1)}…` : line

const oneLine = (text: string): string => shorten(firstLine(text) ?? '')

const hookFailureNotice = (hook: Extract<SDKMessage, { subtype: 'hook_response' }>): string => {
  const exit = hook.exit_code !== undefined ? ` (exit ${hook.exit_code})` : ''
  const line = firstLine(hook.stderr) ?? firstLine(hook.output)
  return `${hook.hook_name} hook failed${exit}${line !== undefined ? `: ${shorten(line)}` : ''}`
}

const pluginInstallFailureNotice = (
  install: Extract<SDKMessage, { subtype: 'plugin_install' }>
): string =>
  ['Plugin install failed', install.name, oneLine(install.error ?? '')]
    .filter((part) => part !== undefined && part !== '')
    .join(': ')

const memoryName = (path: string): string =>
  path.startsWith('<synthesis:')
    ? 'synthesized memories'
    : (path
        .split(/[\\/]/)
        .filter((segment) => segment.length > 0)
        .at(-1) ?? path)

const memoryRecallNotice = (
  memories: Extract<SDKMessage, { subtype: 'memory_recall' }>['memories']
): string => {
  const names = memories
    .slice(0, MEMORY_NAMES_SHOWN)
    .map((memory) => memoryName(memory.path))
    .join(', ')
  const rest = memories.length - MEMORY_NAMES_SHOWN
  return `Recalled from memory: ${names}${rest > 0 ? ` and ${rest} more` : ''}`
}

const refusalMessage = (
  refusal: Extract<SDKMessage, { subtype: 'model_refusal_no_fallback' }>
): string => {
  const reason = refusal.api_refusal_explanation || refusal.content
  return reason
    ? `${refusal.original_model} declined the request: ${reason}`
    : `${refusal.original_model} declined the request`
}

const ENDS_TURN_STATUS: ReadonlySet<OutboundMessage['_tag']> = new Set([
  'AssistantTextDelta',
  'AssistantThinkingDelta',
  'ToolCallStarted',
  'TurnCompleted',
  'TurnErrored',
  'TurnParked'
])

const endsTurnStatus = (outbound: OutboundMessage): boolean =>
  ENDS_TURN_STATUS.has(outbound._tag) &&
  !(outbound._tag === 'ToolCallStarted' && outbound.parentToolCallId !== undefined)

/**
 * Folds the Agent SDK's raw message stream into {@link OutboundMessage}s for one agent session.
 * `step` takes one SDK message, in arrival order, and returns the protocol messages it produces
 * in emission order; it returns an empty array for a message with no protocol effect.
 */
export interface SessionEventReducer {
  readonly step: (message: SDKMessage) => ReadonlyArray<OutboundMessage>
  /**
   * The protocol messages that settle every tool call still awaiting its result, a background
   * subagent's included, each as an error saying Claude Code ended first. Call it once, after the
   * stream's last message, when the Claude Code process has ended.
   */
  readonly end: () => ReadonlyArray<OutboundMessage>
}

const ENDED_BEFORE_RESULT = 'Claude Code ended before this call finished.'
const INPUT_NOT_FINISHED = "The turn ended before this call's input finished streaming."
const INPUT_PROGRESS_STEP_BYTES = 256

interface ToolCallResult {
  readonly output: string
  readonly isError: boolean
  readonly sourceId: string | undefined
  readonly imagePaths?: ReadonlyArray<string>
}

interface PendingToolCall {
  readonly name: string
  readonly input: Record<string, unknown>
  readonly parentToolCallId?: string
  background?: true
}

/**
 * Builds a fresh {@link SessionEventReducer}. Each instance is single-use and
 * stateful: it accumulates streaming tool input and remembers which tool calls
 * are awaiting their result, so a `ToolCallCompleted` is emitted only once the
 * matching tool result arrives (or the turn ends), reflecting real execution
 * time rather than the moment the tool's input finished streaming. It also
 * remembers the uuid of the most recent assistant message seen, so each
 * `CheckpointAvailable` it emits for a user turn carries that uuid as
 * `resumeAnchorUuid` — the point `resumeSessionAt` must branch at to resume
 * up to but excluding that user turn. `continuesFrom` is the uuid of the last
 * assistant message of the conversation this stream continues, or none for a new
 * conversation; until the stream delivers an assistant message of its own, user
 * turns carry it as `resumeAnchorUuid`. When the account refuses a turn (a rejected usage limit
 * the plan's overage does not cover, or a signed-out account) and the turn's `result` fails, the
 * reducer ends the turn with `TurnParked` instead of `TurnErrored`. When the model refuses the
 * turn and no fallback model retries it, the reducer ends the turn with `TurnErrored` naming the
 * refusal instead of `TurnCompleted`. A subagent's messages (non-null `parent_tool_use_id`) become
 * `SubagentContentReceived` and tool-call messages carrying `parentToolCallId`; they never change
 * the main conversation's resume anchor. An `Agent` call whose tool result is not an error and
 * reports a background launch (`tool_use_result.status` is `async_launched` or `remote_launched`)
 * stays awaiting its result past the turn's end, with the steps of its subagent, until the
 * `task_notification` naming it settles it with that notification's summary
 * (an error unless its status is `completed`). An `Agent` call at any depth is held the same way
 * when its `task_started` says `is_backgrounded`; it and the calls below it are settled by its own
 * notification, not by the notification of the subagent that launched it. A heartbeat `tool_progress` (`<id>-heartbeat-<n>`)
 * updates the `Agent` call `<id>` while that call awaits its result. Which Agent SDK messages are
 * shown is recorded in `docs/designs/agent-sdk-message-display.md`. While a tool call's input
 * streams, `ToolCallUpdated` reports `inputBytes` each time it crosses a multiple of 256. A call
 * whose input is still streaming when the turn's `result` arrives completes as an error.
 */
export const makeSessionEventReducer = (
  continuesFrom: Option.Option<string>
): SessionEventReducer => {
  const toolCallsByBlockIndex = new Map<number, { id: string; name: string; bytes: number }>()
  const partialJsonByBlockIndex = new Map<number, string>()
  const pendingToolCalls = new Map<string, PendingToolCall>()
  let lastAssistantUuid = Option.getOrUndefined(continuesFrom)
  let lastRateLimitStatus: string | undefined
  let lastRejectedResetsAt: number | null = null
  let parkCause: ParkCause | null = null
  let refusal: string | null = null
  let turnStatus: string | null = null

  const completeToolCall = (
    toolCallId: string,
    result?: ToolCallResult
  ): OutboundMessage | undefined => {
    const pending = pendingToolCalls.get(toolCallId)
    if (!pending) return undefined
    pendingToolCalls.delete(toolCallId)
    return ToolCallCompleted.make({
      toolCallId,
      toolName: pending.name,
      input: pending.input,
      output: result?.output ?? '',
      isError: result?.isError ?? false,
      ...(result?.sourceId !== undefined ? { sourceId: result.sourceId } : {}),
      ...(result?.imagePaths !== undefined && result.imagePaths.length > 0
        ? { imagePaths: result.imagePaths }
        : {}),
      ...parented(pending.parentToolCallId)
    })
  }

  const subagentBlock = (
    parentToolCallId: string,
    block: AssistantContentBlock
  ): ReadonlyArray<OutboundMessage> => {
    switch (block.type) {
      case 'thinking':
      case 'text': {
        const text = block.type === 'thinking' ? block.thinking : block.text
        return text === ''
          ? []
          : [SubagentContentReceived.make({ parentToolCallId, kind: block.type, text })]
      }
      case 'tool_use': {
        const input: Record<string, unknown> = Predicate.isObject(block.input) ? block.input : {}
        pendingToolCalls.set(block.id, { name: block.name, input, parentToolCallId })
        return [
          ToolCallStarted.make({ toolCallId: block.id, toolName: block.name, parentToolCallId }),
          ToolCallUpdated.make({ toolCallId: block.id, input })
        ]
      }
      default:
        return []
    }
  }

  const inputProgress = (blockIndex: number, partialJson: string): OutboundMessage[] => {
    const toolCall = toolCallsByBlockIndex.get(blockIndex)
    if (!toolCall) return []
    const before = Math.floor(toolCall.bytes / INPUT_PROGRESS_STEP_BYTES)
    toolCall.bytes += Buffer.byteLength(partialJson, 'utf8')
    return Math.floor(toolCall.bytes / INPUT_PROGRESS_STEP_BYTES) > before
      ? [ToolCallUpdated.make({ toolCallId: toolCall.id, inputBytes: toolCall.bytes })]
      : []
  }

  const settlesWith = (toolCallId: string, agentCallId: string): boolean => {
    const pending = pendingToolCalls.get(toolCallId)
    if (pending?.parentToolCallId === undefined || pending.background === true) return false
    return (
      pending.parentToolCallId === agentCallId || settlesWith(pending.parentToolCallId, agentCallId)
    )
  }

  const runsInBackground = (toolCallId: string): boolean => {
    const pending = pendingToolCalls.get(toolCallId)
    const parentToolCallId = pending?.parentToolCallId
    return (
      pending?.background === true ||
      (parentToolCallId !== undefined && runsInBackground(parentToolCallId))
    )
  }

  const progressTarget = (toolUseId: string): string => {
    const agentCallId = toolUseId.replace(HEARTBEAT_SUFFIX, '')
    return pendingToolCalls.get(agentCallId)?.name === 'Agent' ? agentCallId : toolUseId
  }

  const completeWhere = (
    settles: (toolCallId: string) => boolean,
    resultOf: (toolCallId: string) => ToolCallResult | undefined = () => undefined
  ): OutboundMessage[] =>
    [...pendingToolCalls.keys()].filter(settles).flatMap((toolCallId) => {
      const message = completeToolCall(toolCallId, resultOf(toolCallId))
      return message ? [message] : []
    })

  const flushPendingToolCalls = (): OutboundMessage[] => {
    const streaming = new Set([...toolCallsByBlockIndex.values()].map(({ id }) => id))
    toolCallsByBlockIndex.clear()
    partialJsonByBlockIndex.clear()
    return completeWhere(
      (toolCallId) => !runsInBackground(toolCallId),
      (toolCallId) =>
        streaming.has(toolCallId)
          ? { output: INPUT_NOT_FINISHED, isError: true, sourceId: undefined }
          : undefined
    )
  }

  const launchesBackgroundAgent = (pending: PendingToolCall, toolUseResult: unknown): boolean =>
    pending.name === 'Agent' && isBackgroundLaunch(toolUseResult)

  const settleBackgroundAgent = (
    toolCallId: string,
    notification: { readonly status: string; readonly summary: string }
  ): OutboundMessage[] => {
    const steps = completeWhere((pendingId) => settlesWith(pendingId, toolCallId))
    const agent = completeToolCall(toolCallId, {
      output: notification.summary,
      isError: notification.status !== 'completed',
      sourceId: undefined
    })
    return agent ? [...steps, agent] : steps
  }

  const holdBackgroundedAgent = (task: Extract<SDKMessage, { subtype: 'task_started' }>): void => {
    const pending =
      task.tool_use_id === undefined ? undefined : pendingToolCalls.get(task.tool_use_id)
    if (task.is_backgrounded === true && pending?.name === 'Agent') pending.background = true
  }

  const stepNotice = (message: SDKMessage): ReadonlyArray<OutboundMessage> | undefined => {
    if (message.type === 'tool_progress') {
      return [
        ToolCallUpdated.make({
          toolCallId: progressTarget(message.tool_use_id),
          elapsedSeconds: message.elapsed_time_seconds
        })
      ]
    }
    if (message.type === 'rate_limit_event') {
      const { status, rateLimitType } = message.rate_limit_info
      if (refusedByLimit(message.rate_limit_info)) {
        lastRejectedResetsAt = resetsAtMillis(message.rate_limit_info)
        parkCause = UsageLimit.make({ resetsAt: lastRejectedResetsAt })
      }
      const entered = status !== lastRateLimitStatus
      lastRateLimitStatus = status
      return entered && status === 'allowed_warning'
        ? [SessionNotice.make({ text: rateLimitWarning(rateLimitType) })]
        : []
    }
    if (message.type === 'auth_status') {
      const outbound: OutboundMessage[] = []
      if (message.isAuthenticating) {
        outbound.push(TurnStatusChanged.make({ label: SIGNING_IN_LABEL }))
      } else if (turnStatus === SIGNING_IN_LABEL) {
        outbound.push(TurnStatusChanged.make({ label: null }))
      }
      if (message.error !== undefined) {
        outbound.push(SessionNotice.make({ text: `Sign-in failed: ${message.error}` }))
      }
      return outbound
    }
    if (message.type !== 'system') return undefined
    switch (message.subtype) {
      case 'local_command_output':
        return [
          AssistantMessageReceived.make({
            message: { role: 'assistant', content: message.content },
            sourceId: message.uuid
          })
        ]
      case 'api_retry':
        return [TurnStatusChanged.make({ label: retryLabel(message) })]
      case 'thinking_tokens':
        return [TurnStatusChanged.make({ label: thinkingLabel(message.estimated_tokens) })]
      case 'status':
        return [
          ...(message.status === 'compacting'
            ? [TurnStatusChanged.make({ label: COMPACTING_LABEL })]
            : turnStatus === COMPACTING_LABEL
              ? [TurnStatusChanged.make({ label: null })]
              : []),
          ...(message.compact_result === 'failed'
            ? compactionFailedEvents(message.compact_error)
            : [])
        ]
      case 'model_refusal_fallback':
        return [
          SessionNotice.make({
            text: `${message.original_model} declined the request; retried on ${message.fallback_model}`
          })
        ]
      case 'model_refusal_no_fallback':
        refusal = refusalMessage(message)
        return []
      case 'hook_response':
        return message.outcome === 'error'
          ? [SessionNotice.make({ text: hookFailureNotice(message) })]
          : []
      case 'plugin_install':
        return message.status === 'failed'
          ? [SessionNotice.make({ text: pluginInstallFailureNotice(message) })]
          : []
      case 'notification':
        return message.priority === 'high' || message.priority === 'immediate'
          ? [SessionNotice.make({ text: oneLine(message.text) })]
          : []
      case 'memory_recall':
        return message.memories.length > 0
          ? [SessionNotice.make({ text: memoryRecallNotice(message.memories) })]
          : []
      case 'background_tasks_changed':
        return [
          BackgroundTasksChanged.make({
            tasks: message.tasks
              .filter((task) => task.ambient !== true)
              .map((task) => ({
                taskId: task.task_id,
                description: task.description,
                kind: task.task_type === 'local_bash' ? 'command' : 'other'
              }))
          })
        ]
      case 'informational':
        return message.level === 'info' || message.tool_use_id !== undefined
          ? []
          : [SessionNotice.make({ text: message.content })]
      case 'permission_denied':
        return [
          ToolCallUpdated.make({
            toolCallId: message.tool_use_id,
            detail: `Denied: ${message.decision_reason ?? message.message}`
          })
        ]
      case 'task_progress':
        return message.tool_use_id === undefined
          ? []
          : [
              ToolCallUpdated.make({
                toolCallId: message.tool_use_id,
                detail: taskProgressDetail(message)
              })
            ]
      case 'task_started':
        holdBackgroundedAgent(message)
        return []
      case 'task_notification':
        if (
          message.tool_use_id !== undefined &&
          pendingToolCalls.get(message.tool_use_id)?.background === true
        ) {
          return settleBackgroundAgent(message.tool_use_id, message)
        }
        return message.tool_use_id === undefined || message.status !== 'failed'
          ? []
          : [
              ToolCallUpdated.make({
                toolCallId: message.tool_use_id,
                detail: `Failed: ${message.summary}`
              })
            ]
      default:
        return undefined
    }
  }

  const stepMessage = (message: SDKMessage): ReadonlyArray<OutboundMessage> => {
    if (message.type === 'system' && message.subtype === 'init') {
      // The streamed init message lists command names only (no descriptions). The
      // full list -- with descriptions and argument hints -- is fetched once at
      // session start via query.supportedCommands() in session.ts, so this
      // branch deliberately emits only SessionStarted and leaves the command list
      // to that warm-up (and to later commands_changed messages). Emitting the
      // names-only list here too would race the warm-up and could clobber the
      // enriched list with empty descriptions.
      return [SessionStarted.make({ sessionId: SessionId.make(message.session_id) })]
    }

    if (message.type === 'system' && message.subtype === 'commands_changed') {
      return [
        SlashCommandsAvailable.make({
          commands: message.commands.map(toSlashCommandInfo)
        })
      ]
    }

    if (message.type === 'system' && message.subtype === 'compact_boundary') {
      const { trigger, pre_tokens, post_tokens } = message.compact_metadata
      return [
        ConversationCompacted.make({
          trigger,
          preTokens: pre_tokens,
          ...(post_tokens !== undefined ? { postTokens: post_tokens } : {})
        })
      ]
    }

    if (message.type === 'conversation_reset') {
      return [
        ...completeWhere(() => true),
        ConversationReset.make({ newSessionId: SessionId.make(message.new_conversation_id) })
      ]
    }

    if (message.type === 'assistant') {
      if (message.error === 'rate_limit' && parkCause?._tag !== 'UsageLimit') {
        parkCause = UsageLimit.make({ resetsAt: lastRejectedResetsAt })
      }
      if (message.error === 'authentication_failed') parkCause = SignedOut.make({})
      const parentToolCallId = message.parent_tool_use_id
      if (parentToolCallId !== null) {
        return message.message.content.flatMap((block) => subagentBlock(parentToolCallId, block))
      }
      lastAssistantUuid = message.uuid
      const text = message.message.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('')
      if (!text) return []
      if (message.message.stop_reason !== 'refusal') {
        refusal = null
      }
      const conversationMessage: ConversationMessage = { role: 'assistant', content: text }
      return [
        AssistantMessageReceived.make({ message: conversationMessage, sourceId: message.uuid })
      ]
    }

    if (message.type === 'result') {
      const flushed = [...flushPendingToolCalls(), ...turnUsage(message)]
      const cause = parkCause
      const refused = refusal
      parkCause = null
      refusal = null
      lastRejectedResetsAt = null
      if (cause !== null && (message.subtype !== 'success' || message.is_error)) {
        return [...flushed, TurnParked.make({ cause })]
      }
      if (refused !== null) {
        return [...flushed, TurnErrored.make({ error: { message: refused } })]
      }
      if (message.subtype === 'success') {
        return [...flushed, TurnCompleted.make({})]
      }
      return [
        ...flushed,
        TurnErrored.make({
          error: { message: errorResultMessage(message.subtype, message.errors) }
        })
      ]
    }

    const notice = stepNotice(message)
    if (notice !== undefined) return notice

    if (message.type === 'user') {
      const content = message.message.content
      if (typeof content === 'string' || isImagePrompt(content)) {
        return message.uuid !== undefined && message.parent_tool_use_id === null
          ? [
              CheckpointAvailable.make({
                messageUuid: message.uuid,
                ...(lastAssistantUuid !== undefined ? { resumeAnchorUuid: lastAssistantUuid } : {})
              })
            ]
          : []
      }
      const completed: OutboundMessage[] = []
      const results = content.flatMap((block) => (block.type === 'tool_result' ? [block] : []))
      const toolUseResult = results.length === 1 ? message.tool_use_result : undefined
      for (const block of results) {
        const isError = block.is_error ?? false
        const pending = pendingToolCalls.get(block.tool_use_id)
        if (
          !isError &&
          pending !== undefined &&
          (pending.background === true || launchesBackgroundAgent(pending, toolUseResult))
        ) {
          pending.background = true
          continue
        }
        const completion = completeToolCall(block.tool_use_id, {
          output: flattenToolResultContent(block.content),
          isError,
          sourceId: message.uuid,
          ...(pending !== undefined
            ? { imagePaths: toolResultImagePaths(pending.name, pending.input, block.content) }
            : {})
        })
        if (completion) completed.push(completion)
      }
      return completed
    }

    if (message.type !== 'stream_event' || message.parent_tool_use_id !== null) return []
    const streamEvent = message.event

    if (
      streamEvent.type === 'content_block_start' &&
      streamEvent.content_block.type === 'tool_use'
    ) {
      const { id, name } = streamEvent.content_block
      toolCallsByBlockIndex.set(streamEvent.index, { id, name, bytes: 0 })
      partialJsonByBlockIndex.set(streamEvent.index, '')
      pendingToolCalls.set(id, { name, input: {} })
      return [ToolCallStarted.make({ toolCallId: id, toolName: name })]
    }

    if (streamEvent.type === 'content_block_delta') {
      if (streamEvent.delta.type === 'text_delta') {
        return [AssistantTextDelta.make({ text: streamEvent.delta.text })]
      }
      if (streamEvent.delta.type === 'thinking_delta') {
        return [AssistantThinkingDelta.make({ text: streamEvent.delta.thinking })]
      }
      if (streamEvent.delta.type === 'input_json_delta') {
        const existing = partialJsonByBlockIndex.get(streamEvent.index) ?? ''
        partialJsonByBlockIndex.set(streamEvent.index, existing + streamEvent.delta.partial_json)
        return inputProgress(streamEvent.index, streamEvent.delta.partial_json)
      }
      return []
    }

    if (streamEvent.type === 'content_block_stop') {
      const toolCall = toolCallsByBlockIndex.get(streamEvent.index)
      if (!toolCall) return []
      const input = parseToolInput(partialJsonByBlockIndex.get(streamEvent.index) ?? '')
      toolCallsByBlockIndex.delete(streamEvent.index)
      partialJsonByBlockIndex.delete(streamEvent.index)
      pendingToolCalls.set(toolCall.id, { name: toolCall.name, input })
      return [ToolCallUpdated.make({ toolCallId: toolCall.id, input })]
    }

    return []
  }

  const trackTurnStatus = (outbound: OutboundMessage): ReadonlyArray<OutboundMessage> => {
    if (outbound._tag === 'TurnStatusChanged') {
      if (outbound.label === turnStatus) return []
      turnStatus = outbound.label
      return [outbound]
    }
    if (turnStatus === null || !endsTurnStatus(outbound)) return [outbound]
    turnStatus = null
    return [TurnStatusChanged.make({ label: null }), outbound]
  }

  const step = (message: SDKMessage): ReadonlyArray<OutboundMessage> =>
    stepMessage(message).flatMap(trackTurnStatus)

  const end = (): ReadonlyArray<OutboundMessage> =>
    [...pendingToolCalls.keys()].flatMap((toolCallId) => {
      const message = completeToolCall(toolCallId, {
        output: ENDED_BEFORE_RESULT,
        isError: true,
        sourceId: undefined
      })
      return message ? [message] : []
    })

  return { step, end }
}
