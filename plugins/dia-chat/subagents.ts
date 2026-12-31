import type {
  MessagePart,
  PaneChatState,
  SubagentStep,
  SubagentToolCallPart,
  ToolCallPart
} from '@dia-plugin/dia-run-events/chat'
import { isSubagentCall } from '@dia-plugin/dia-run-events/chat'
import { Duration } from 'effect'
import { formatElapsed } from './elapsed'

/** How a subagent stands: still working, failed, or finished. */
export type SubagentStatus = 'running' | 'failed' | 'done'

/** The one line under a subagent's title. Branch on `kind`. */
export type SubagentLine =
  | { readonly kind: 'action'; readonly step: SubagentToolCallPart }
  | { readonly kind: 'thinking' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly text: string }
  | { readonly kind: 'result'; readonly text: string }

/** What dia shows about one subagent. Make it with {@link subagentOf}. */
export interface Subagent {
  /** The id of the `Agent` call that started it. */
  readonly toolCallId: string
  /** The call's `description` input, else `Subagent`. */
  readonly description: string
  /** The call's `subagent_type` input. */
  readonly subagentType: string | undefined
  /** The call's `prompt` input. */
  readonly prompt: string | undefined
  /** Whether it is running, failed or done. */
  readonly status: SubagentStatus
  /** The tool calls among its steps. */
  readonly toolCount: number
  /**
   * How long it ran, or has run so far; while running, never less than the time Claude Code last
   * reported. `undefined` when the times are not known.
   */
  readonly elapsedMs: number | undefined
  /** The line under its title: its latest step while running, else its failure or result. */
  readonly line: SubagentLine | undefined
  /** Its steps in arrival order. */
  readonly steps: ReadonlyArray<SubagentStep>
  /**
   * Once it is not running and the text is not blank: the report it handed back through its last
   * `SubagentHandback` call, else its output without the `agentId` trailer, or its error text when
   * failed. `undefined` when the output only points to a report dia did not receive.
   */
  readonly result: string | undefined
}

const stringInput = (
  input: Record<string, unknown> | undefined,
  key: string
): string | undefined => {
  const value = input?.[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

const firstLine = (text: string): string | undefined =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '')

const outputText = (output: unknown): string | undefined =>
  typeof output === 'string' && output.trim() !== '' ? output : undefined

const POINTER_PREFIX = "This agent's report was delivered to you as a message from"
const AGENT_TRAILER =
  /(?:^|\n)agentId: \S+ \(use SendMessage[^\n]*\n?(?:<usage>[\s\S]*<\/usage>)?\s*$/

const reportIn = (step: SubagentStep): string | undefined => {
  if (step.type !== 'tool-call' || step.name !== 'SubagentHandback') return undefined
  const kind = step.input?.kind
  return kind === undefined || kind === 'report' ? stringInput(step.input, 'message') : undefined
}

const agentOutputReport = (output: unknown): string | undefined => {
  const text = outputText(output)?.replace(AGENT_TRAILER, '').trim()
  return text === undefined || text === '' || text.startsWith(POINTER_PREFIX) ? undefined : text
}

const resultOf = (
  status: SubagentStatus,
  output: unknown,
  steps: ReadonlyArray<SubagentStep>
): string | undefined => {
  if (status === 'running') return undefined
  if (status === 'failed') return outputText(output)
  return steps.flatMap((step) => reportIn(step) ?? []).at(-1) ?? agentOutputReport(output)
}

const stepLine = (step: SubagentStep | undefined): SubagentLine | undefined => {
  if (step === undefined) return undefined
  if (step.type === 'tool-call') return { kind: 'action', step }
  if (step.type === 'thinking') return { kind: 'thinking' }
  const text = firstLine(step.content)
  return text === undefined ? undefined : { kind: 'text', text }
}

const settledLine = (
  status: SubagentStatus,
  result: string | undefined
): SubagentLine | undefined => {
  const text = result === undefined ? undefined : firstLine(result)
  if (status === 'failed') {
    return { kind: 'failure', text: text === undefined ? 'Failed' : `Failed: ${text}` }
  }
  return text === undefined ? undefined : { kind: 'result', text }
}

const statusOf = (part: ToolCallPart): SubagentStatus =>
  part.state === 'running' ? 'running' : part.isError === true ? 'failed' : 'done'

const elapsedOf = (
  part: ToolCallPart,
  status: SubagentStatus,
  nowMs: number | undefined
): number | undefined => {
  const endMs = part.endedAt ?? (status === 'running' ? nowMs : undefined)
  const observedMs =
    part.startedAt === undefined || endMs === undefined
      ? undefined
      : Math.max(0, endMs - part.startedAt)
  const reportedMs =
    status === 'running' && part.elapsedSeconds !== undefined
      ? Duration.toMillis(Duration.seconds(part.elapsedSeconds))
      : undefined
  if (reportedMs === undefined) return observedMs
  return observedMs === undefined ? reportedMs : Math.max(observedMs, reportedMs)
}

/**
 * How long the subagent that `part` started ran, or has run by `nowMs` (epoch milliseconds) while
 * running; the same value as {@link subagentOf}'s `elapsedMs`, without building the rest of the
 * subagent. `undefined` when the times are not known.
 */
export const subagentElapsedMs = (
  part: ToolCallPart,
  nowMs: number | undefined
): number | undefined => elapsedOf(part, statusOf(part), nowMs)

/**
 * The subagent that `part` started, with a running one timed against `nowMs` (epoch
 * milliseconds); `undefined` when `part` is not a call that started a subagent.
 */
export const subagentOf = (part: MessagePart, nowMs: number | undefined): Subagent | undefined => {
  if (!isSubagentCall(part)) return undefined
  const steps = part.subagentSteps ?? []
  const status = statusOf(part)
  const result = resultOf(status, part.output, steps)
  return {
    toolCallId: part.toolCallId,
    description: stringInput(part.input, 'description') ?? 'Subagent',
    subagentType: stringInput(part.input, 'subagent_type'),
    prompt: stringInput(part.input, 'prompt'),
    status,
    toolCount: steps.filter((step) => step.type === 'tool-call').length,
    elapsedMs: elapsedOf(part, status, nowMs),
    line: status === 'running' ? stepLine(steps.at(-1)) : settledLine(status, result),
    steps,
    result
  }
}

/** Every subagent in `state`, in transcript order, with running ones timed against `nowMs`. */
export const subagentsIn = (
  state: PaneChatState,
  nowMs: number | undefined
): ReadonlyArray<Subagent> =>
  state.messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      const subagent = subagentOf(part, nowMs)
      return subagent === undefined ? [] : [subagent]
    })
  )

/** Whether any subagent in `state` is still running. */
export const anySubagentRunning = (state: PaneChatState): boolean =>
  state.messages.some((message) =>
    message.parts.some((part) => isSubagentCall(part) && part.state === 'running')
  )

/** The name of each {@link SubagentStatus} as dia shows it. */
export const SUBAGENT_STATUS_NAME: Record<SubagentStatus, string> = {
  running: 'Running',
  failed: 'Failed',
  done: 'Done'
}

/** `tool` for a count of one, else `tools`. */
export const toolNoun = (count: number): string => (count === 1 ? 'tool' : 'tools')

/**
 * The subagent's facts as one line: its status (none when done), its tool count when it made any
 * tool call, and its time when known, such as `Running, 7 tools, 42s` or `2 tools, 8s`.
 */
export const subagentFacts = (subagent: Subagent): string =>
  [
    subagent.status === 'done' ? undefined : SUBAGENT_STATUS_NAME[subagent.status],
    subagent.toolCount === 0 ? undefined : `${subagent.toolCount} ${toolNoun(subagent.toolCount)}`,
    subagent.elapsedMs === undefined ? undefined : formatElapsed(subagent.elapsedMs)
  ]
    .filter((fact) => fact !== undefined)
    .join(', ')
