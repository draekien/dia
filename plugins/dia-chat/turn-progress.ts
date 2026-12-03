import type { PaneChatState } from '@shared/domain/pane-chat'

const runningToolCallProgress = (state: PaneChatState): string =>
  JSON.stringify(
    state.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === 'tool-call' && part.state === 'running'
          ? [[part.toolCallId, part.elapsedSeconds ?? null, part.detail ?? null]]
          : []
      )
    )
  )

/**
 * A string that changes whenever `state`'s in-flight turn reports progress: a new message or part,
 * more text or thinking in the last part, a tool call finishing, a new `elapsedSeconds` or `detail`
 * on any running tool call in the pane, or a new turn status. Pass it to `useElapsedClock` as
 * `activitySignature`. Equal strings mean no progress; the string's format is not part of the contract.
 */
export const turnProgressSignature = (state: PaneChatState): string => {
  const last = state.messages.at(-1)
  const lastPart = last?.parts.at(-1)
  const detail =
    lastPart === undefined
      ? ''
      : lastPart.type === 'tool-call'
        ? lastPart.state
        : String(lastPart.content.length)
  return `${state.messages.length}:${last?.parts.length ?? 0}:${detail}:${state.turnStatus ?? ''}:${state.isLoading ? runningToolCallProgress(state) : ''}`
}
