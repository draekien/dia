import { Schema } from 'effect'
import type { IpcEvent } from '../ipc/contract'
import type { AgentEvent } from './agent-event'
import { type AttentionState, UserInputRequest } from './attention'
import { ContextUsage } from './context-usage'
import { ParkCause } from './parking'
import { Uuid } from './uuid'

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
  request: Schema.optional(UserInputRequest)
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

/** The status an overview row shows. Order rows with {@link statusRank}. */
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
 * What the overview shows for one tab: its status and its activity line. `turnStatus`, present
 * while the running turn is in a named state (retrying, compacting, thinking), replaces the
 * activity line until that state ends. `parked`, present while the tab's agent is parked, says
 * why the account refused its turn. `contextUsage`, present once the tab's session has reported
 * one, is the latest reading of how full its context window is.
 */
export const RunSummary = Schema.Struct({
  paneId: Uuid,
  status: RunSummaryStatus,
  activity: Activity,
  turnStatus: Schema.optional(Schema.String),
  parked: Schema.optional(ParkCause),
  contextUsage: Schema.optional(ContextUsage)
})
export type RunSummary = typeof RunSummary.Type

const TARGET_FIELDS = ['file_path', 'command', 'pattern', 'url', 'path'] as const

const toolTarget = (input: Readonly<Record<string, unknown>>): string | null =>
  TARGET_FIELDS.map((field) => input[field]).find(
    (value): value is string => typeof value === 'string' && value.length > 0
  ) ?? null

const describeTarget = (target: string | null): string => (target === null ? '' : ` ${target}`)

const needsInputReason = (request: UserInputRequest): string => {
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

const isParked = (summary: RunSummary): boolean =>
  summary.status._tag === 'StatusParked' ||
  (summary.status._tag === 'StatusNeedsInput' && summary.parked !== undefined)

const PARKED_REASON: Record<ParkCause['_tag'], string> = {
  UsageLimit: 'Usage limit reached',
  SignedOut: 'Claude Code is not signed in'
}

const foldAttention = (summary: RunSummary, attention: AttentionState): RunSummary => {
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
      return { ...resumed, status: StatusFinished.make({}) }
    case 'Errored':
    case 'Crashed':
      return { ...resumed, status: StatusFailed.make({ reason: attention.error.message }) }
  }
}

const withActivity = (summary: RunSummary, activity: Activity): RunSummary =>
  summary.activity._tag === 'Todo' ? summary : { ...summary, activity }

/** A summary for a tab dia has no live events for: idle, with the last activity it saved. */
export const idleSummary = (paneId: string, activity: Activity): RunSummary =>
  RunSummary.make({ paneId, status: StatusIdle.make({}), activity })

const foldToolActivity = (summary: RunSummary, event: AgentEvent): RunSummary => {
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
export const foldSummary = (summary: RunSummary, event: IpcEvent): RunSummary => {
  if (!('paneId' in event) || event.paneId !== summary.paneId) return summary
  switch (event._tag) {
    case 'PaneTurnStatusChanged':
      return event.label === null
        ? withoutTurnStatus(summary)
        : { ...summary, turnStatus: event.label }
    case 'PaneUserMessagesSent':
      return { ...withoutParked(withoutTurnStatus(summary)), status: StatusWorking.make({}) }
    case 'PaneAgentEvent':
      return foldToolActivity(summary, event.agentEvent)
    case 'PaneAttentionChanged':
      return foldAttention(summary, event.attention)
    case 'PaneContextUsageChanged':
      return { ...summary, contextUsage: event.usage }
    default:
      return summary
  }
}

/** The summary once the user has shown the tab: finished becomes idle; other statuses stay. */
export const markShown = (summary: RunSummary): RunSummary =>
  summary.status._tag === 'StatusFinished' ? { ...summary, status: StatusIdle.make({}) } : summary

const STATUS_RANK: Record<RunSummaryStatus['_tag'], number> = {
  StatusNeedsInput: 0,
  StatusFailed: 1,
  StatusParked: 2,
  StatusWorking: 3,
  StatusFinished: 4,
  StatusIdle: 5
}

/**
 * The overview order of a status: needs input 0, failed 1, parked 2, working 3, finished 4,
 * idle 5. A lower rank is more urgent.
 */
export const statusRank = (status: RunSummaryStatus): number => STATUS_RANK[status._tag]
