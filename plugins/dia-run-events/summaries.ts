import { ServiceKey, Uuid } from '@dia/plugin'
import {
  type AgentEvents,
  Attention,
  ContextUsage,
  ParkCause
} from '@dia-plugin/dia-agent-adapters/session'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Array as Arr, Predicate, Schema, Stream } from 'effect'
import type * as PaneEvents from './events'

/** Activity line from the agent's current `TodoWrite` item. */
export const Todo = Schema.TaggedStruct('Todo', { text: Schema.String })
export type Todo = typeof Todo.Type

/** Activity line from the agent's last tool call; `target` is the file, command or URL it acted on. */
export const ToolUse = Schema.TaggedStruct('ToolUse', {
  tool: Schema.String,
  target: Schema.NullOr(Schema.String)
})
export type ToolUse = typeof ToolUse.Type

/** No activity line: the agent has not used a tool since dia first saw it. */
export const NoActivity = Schema.TaggedStruct('NoActivity', {})
export type NoActivity = typeof NoActivity.Type

/** The second line of an overview row when the agent neither needs input nor failed. */
export const Activity = Schema.Union([Todo, ToolUse, NoActivity])
export type Activity = typeof Activity.Type

/**
 * The agent waits for the user; `reason` states what it asks. `request`, present while the agent
 * waits on a permission, question or plan review, is the prompt to show and answer.
 */
export const StatusNeedsInput = Schema.TaggedStruct('StatusNeedsInput', {
  reason: Schema.String,
  request: Schema.optional(Attention.UserInputRequest)
})
export type StatusNeedsInput = typeof StatusNeedsInput.Type

/** The agent's session failed; `reason` is the error message. */
export const StatusFailed = Schema.TaggedStruct('StatusFailed', { reason: Schema.String })
export type StatusFailed = typeof StatusFailed.Type

/**
 * The agent waits for the usage limit to reset. At `until` (epoch ms) dia sends `continue` when
 * `resumedBy` is `'dia'`, or the agent starts to need the user when it is `'user'`.
 */
export const StatusParked = Schema.TaggedStruct('StatusParked', {
  until: Schema.Int,
  resumedBy: Schema.Literals(['dia', 'user'])
})
export type StatusParked = typeof StatusParked.Type

/** The agent is running a turn. */
export const StatusWorking = Schema.TaggedStruct('StatusWorking', {})
export type StatusWorking = typeof StatusWorking.Type

/** The agent finished a turn the user has not seen yet. */
export const StatusFinished = Schema.TaggedStruct('StatusFinished', {})
export type StatusFinished = typeof StatusFinished.Type

/** The agent has nothing new to show. */
export const StatusIdle = Schema.TaggedStruct('StatusIdle', {})
export type StatusIdle = typeof StatusIdle.Type

/** The status an overview row shows. Compare the urgency of two with {@link statusRank}. */
export const RunSummaryStatus = Schema.Union([
  StatusNeedsInput,
  StatusFailed,
  StatusParked,
  StatusWorking,
  StatusFinished,
  StatusIdle
])
export type RunSummaryStatus = typeof RunSummaryStatus.Type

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
 * What the overview shows for one tab: its status and its activity line. `turnStatus`, present
 * while the running turn is in a named state (retrying, compacting, thinking), replaces the
 * activity line until that state ends. `parked`, present while the tab's agent is parked, says
 * why the account refused its turn. `contextUsage`, present once the tab's session has reported
 * one, is the latest reading of how full its context window is. `subagents`, present while a
 * subagent the agent started runs, keeps the row `Working` after the turn ends; read it through
 * {@link subagentsRunningAfterTurn}.
 */
export const RunSummary = Schema.Struct({
  paneId: Uuid,
  status: RunSummaryStatus,
  activity: Activity,
  turnStatus: Schema.optional(Schema.String),
  parked: Schema.optional(ParkCause),
  contextUsage: Schema.optional(ContextUsage),
  subagents: Schema.optional(RunningSubagents)
})
export type RunSummary = typeof RunSummary.Type

const TARGET_FIELDS = ['file_path', 'command', 'pattern', 'url', 'path'] as const

const toolTarget = (input: Readonly<Record<string, unknown>>): string | null =>
  TARGET_FIELDS.map((field) => input[field]).find(
    (value): value is string => typeof value === 'string' && value.length > 0
  ) ?? null

const describeTarget = (target: string | null): string => (target === null ? '' : ` ${target}`)

const needsInputReason = (request: Attention.UserInputRequest): string => {
  switch (request._tag) {
    case 'PermissionRequest':
      return `Allow ${request.toolName}${describeTarget(toolTarget(request.input))}?`
    case 'ClarifyingQuestion':
      return request.questions[0]?.question ?? 'Answer the question'
    case 'PlanReview':
      return 'Review the plan'
  }
}

const todoActivity = (input: Readonly<Record<string, unknown>>): Activity => {
  const todos = Array.isArray(input.todos) ? (input.todos as ReadonlyArray<unknown>) : []
  const current = todos.find(
    (todo): todo is Record<string, unknown> =>
      typeof todo === 'object' &&
      todo !== null &&
      (todo as Record<string, unknown>).status === 'in_progress'
  )
  const text = [current?.activeForm, current?.content].find(
    (value): value is string => typeof value === 'string' && value.length > 0
  )
  return text === undefined
    ? ToolUse.make({ tool: 'TodoWrite', target: null })
    : Todo.make({ text })
}

const withoutTurnStatus = (summary: RunSummary): RunSummary => {
  if (summary.turnStatus === undefined) return summary
  const { turnStatus: _ended, ...rest } = summary
  return rest
}

const withoutParked = (summary: RunSummary): RunSummary => {
  if (summary.parked === undefined) return summary
  const { parked: _resumed, ...rest } = summary
  return rest
}

const withoutSubagents = (summary: RunSummary): RunSummary => {
  if (summary.subagents === undefined) return summary
  const { subagents: _settled, ...rest } = summary
  return rest
}

const isParked = (summary: RunSummary): boolean =>
  summary.status._tag === 'StatusParked' ||
  (summary.status._tag === 'StatusNeedsInput' && summary.parked !== undefined)

const PARKED_REASON: Record<ParkCause['_tag'], string> = {
  UsageLimit: 'Usage limit reached',
  SignedOut: 'Claude Code is not signed in'
}

const foldAttention = (summary: RunSummary, attention: Attention.AttentionState): RunSummary => {
  switch (attention._tag) {
    case 'ParkedToResume':
      return {
        ...summary,
        status: StatusParked.make({ until: attention.resumesAt, resumedBy: 'dia' }),
        parked: attention.cause
      }
    case 'ParkedUntilReset':
      return {
        ...summary,
        status: StatusParked.make({ until: attention.resetsAt, resumedBy: 'user' }),
        parked: attention.cause
      }
    case 'ParkedForUser':
      return {
        ...summary,
        status: StatusNeedsInput.make({ reason: PARKED_REASON[attention.cause._tag] }),
        parked: attention.cause
      }
  }
  const resumed = withoutParked(summary)
  switch (attention._tag) {
    case 'AwaitingPermission':
      return {
        ...resumed,
        status: StatusNeedsInput.make({
          reason: needsInputReason(attention.request),
          request: attention.request
        })
      }
    case 'Idle':
      if (isParked(summary)) return { ...resumed, status: StatusIdle.make({}) }
      return resumed.status._tag === 'StatusNeedsInput'
        ? { ...resumed, status: StatusWorking.make({}) }
        : resumed
    case 'Completed':
      return resumed.subagents === undefined
        ? { ...resumed, status: StatusFinished.make({}) }
        : {
            ...resumed,
            status: StatusWorking.make({}),
            subagents: { ...resumed.subagents, turnEnded: true }
          }
    case 'Errored':
    case 'Crashed':
      return {
        ...withoutSubagents(resumed),
        status: StatusFailed.make({ reason: attention.error.message })
      }
  }
}

const withActivity = (summary: RunSummary, activity: Activity): RunSummary =>
  summary.activity._tag === 'Todo' ? summary : { ...summary, activity }

/** A summary for a tab dia has no live events for: idle, with the last activity it saved. */
export const idleSummary = (paneId: string, activity: Activity): RunSummary =>
  RunSummary.make({ paneId, status: StatusIdle.make({}), activity })

const isTopLevelAgentCall = (
  event: AgentEvents.AgentEvent
): event is Extract<AgentEvents.AgentEvent, { _tag: 'ToolCallStarted' | 'ToolCallCompleted' }> =>
  (event._tag === 'ToolCallStarted' || event._tag === 'ToolCallCompleted') &&
  event.toolName === 'Agent' &&
  event.parentToolCallId === undefined

const subagentStarted = (summary: RunSummary, toolCallId: string): RunSummary => {
  const running = summary.subagents
  if (running === undefined) {
    return { ...summary, subagents: { toolCallIds: [toolCallId], turnEnded: false } }
  }
  if (running.toolCallIds.includes(toolCallId)) return summary
  return {
    ...summary,
    subagents: { ...running, toolCallIds: [...running.toolCallIds, toolCallId] }
  }
}

const subagentCompleted = (summary: RunSummary, toolCallId: string): RunSummary => {
  const running = summary.subagents
  if (running === undefined || !running.toolCallIds.includes(toolCallId)) return summary
  const remaining = running.toolCallIds.filter((id) => id !== toolCallId)
  if (Arr.isReadonlyArrayNonEmpty(remaining)) {
    return { ...summary, subagents: { ...running, toolCallIds: remaining } }
  }
  const settled = withoutSubagents(summary)
  return running.turnEnded && summary.status._tag === 'StatusWorking'
    ? { ...settled, status: StatusFinished.make({}) }
    : settled
}

const foldSubagents = (summary: RunSummary, event: AgentEvents.AgentEvent): RunSummary => {
  if (!isTopLevelAgentCall(event)) return summary
  return event._tag === 'ToolCallStarted'
    ? subagentStarted(summary, event.toolCallId)
    : subagentCompleted(summary, event.toolCallId)
}

const foldToolActivity = (summary: RunSummary, event: AgentEvents.AgentEvent): RunSummary => {
  switch (event._tag) {
    case 'ToolCallStarted':
      if (event.parentToolCallId !== undefined) return summary
      return withActivity(summary, ToolUse.make({ tool: event.toolName, target: null }))
    case 'ToolCallCompleted':
      if (event.parentToolCallId !== undefined) return summary
      return event.toolName === 'TodoWrite'
        ? { ...summary, activity: todoActivity(event.input) }
        : withActivity(
            summary,
            ToolUse.make({ tool: event.toolName, target: toolTarget(event.input) })
          )
    default:
      return summary
  }
}

/**
 * The summary after one event. Events for other panes, and events that change neither status nor
 * activity, return `summary` unchanged.
 */
export const foldSummary = (summary: RunSummary, event: PaneEvents.PaneEvent): RunSummary => {
  if (!('paneId' in event) || event.paneId !== summary.paneId) return summary
  switch (event._tag) {
    case 'PaneTurnStatusChanged':
      return event.label === null
        ? withoutTurnStatus(summary)
        : { ...summary, turnStatus: event.label }
    case 'PaneUserMessagesSent':
      return {
        ...withoutParked(withoutTurnStatus(summary)),
        status: StatusWorking.make({}),
        ...(summary.subagents === undefined
          ? {}
          : { subagents: { ...summary.subagents, turnEnded: false } })
      }
    case 'PaneAgentEvent':
      return foldSubagents(foldToolActivity(summary, event.agentEvent), event.agentEvent)
    case 'PaneAttentionChanged':
      return foldAttention(summary, event.attention)
    case 'PaneContextUsageChanged':
      return { ...summary, contextUsage: event.usage }
    default:
      return summary
  }
}

/**
 * How many subagents the agent has running after its turn ended, for a row that is `Working` only
 * because of them; `undefined` while the turn runs, when no subagent runs, or when the status is
 * not `Working`.
 */
export const subagentsRunningAfterTurn = (summary: RunSummary): number | undefined =>
  summary.status._tag === 'StatusWorking' && summary.subagents?.turnEnded === true
    ? summary.subagents.toolCallIds.length
    : undefined

/** The summary once the user has shown the tab: finished becomes idle; other statuses stay. */
export const markShown = (summary: RunSummary): RunSummary =>
  summary.status._tag === 'StatusFinished' ? { ...summary, status: StatusIdle.make({}) } : summary

/**
 * Whether the agent of `summary` is parked and only the user can resume it: it is not signed in,
 * or its usage limit has reset or has no known reset time. The banner and the transcript offer
 * Resume for such an agent.
 */
export const awaitsUser = (summary: RunSummary): boolean =>
  summary.parked !== undefined && summary.status._tag === 'StatusNeedsInput'

const STATUS_RANK: Record<RunSummaryStatus['_tag'], number> = {
  StatusNeedsInput: 0,
  StatusFailed: 1,
  StatusParked: 2,
  StatusWorking: 3,
  StatusFinished: 4,
  StatusIdle: 5
}

/**
 * The urgency rank of a status: needs input 0, failed 1, parked 2, working 3, finished 4,
 * idle 5. A lower rank is more urgent.
 */
export const statusRank = (status: RunSummaryStatus): number => STATUS_RANK[status._tag]

/** The one-line status of every tab. */
export interface RunSummaries {
  /** Every summary by pane id, as it is now and again after each change. */
  readonly changes: Stream.Stream<ReadonlyMap<PaneId, RunSummary>>
}

const isRunSummaries = (value: unknown): value is RunSummaries =>
  Predicate.hasProperty(value, 'changes') && Stream.isStream(value.changes)

/** The key `dia-run-events` provides {@link RunSummaries} under on the Host. Read it with `ctx.whenProvided`. */
export const RunSummariesKey = ServiceKey.make<'runSummaries', RunSummaries>(
  'runSummaries',
  isRunSummaries
)
