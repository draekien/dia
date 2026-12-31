import {
  lastConversationMessage,
  type PaneChatState,
  type SubagentStep,
  type ToolCallPart
} from '@dia-plugin/dia-run-events/chat'

const runningStepProgress = (steps: ReadonlyArray<SubagentStep>) =>
  steps.flatMap((step) =>
    step.type === 'tool-call' && step.state === 'running'
      ? [[step.toolCallId, step.elapsedSeconds ?? null, step.detail ?? null]]
      : []
  )

const toolCallProgress = (part: ToolCallPart) => [
  part.toolCallId,
  part.state,
  part.inputBytes ?? null,
  part.elapsedSeconds ?? null,
  part.detail ?? null,
  part.subagentSteps?.length ?? 0,
  runningStepProgress(part.subagentSteps ?? [])
]

const activeToolCallProgress = (state: PaneChatState): string =>
  JSON.stringify(
    state.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === 'tool-call' && (part.state === 'running' || part.subagentSteps !== undefined)
          ? [toolCallProgress(part)]
          : []
      )
    )
  )

/**
 * A string that changes whenever `state`'s in-flight turn reports progress: a new message or part,
 * more text or thinking in the last part, a tool call finishing, a new `inputBytes`, `elapsedSeconds` or
 * `detail` on any running tool call in the pane, a subagent step added or finishing, a new `elapsedSeconds`
 * or `detail` on a subagent's running tool call, or a new turn status. Pass it to
 * `useElapsedClock` as `activitySignature`. Equal strings mean no progress; the string's format is
 * not part of the contract.
 */
export const turnProgressSignature = (state: PaneChatState): string => {
  const last = lastConversationMessage(state.messages)
  const lastPart = last?.parts.at(-1)
  const detail =
    lastPart === undefined
      ? ''
      : lastPart.type === 'tool-call'
        ? lastPart.state
        : String(lastPart.content.length)
  return `${state.messages.length}:${last?.parts.length ?? 0}:${detail}:${state.turnStatus ?? ''}:${state.isLoading ? activeToolCallProgress(state) : ''}`
}
