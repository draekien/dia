import { ToolCallStarted } from '@shared/domain/agent-event'
import { emptyPaneChatState, type PaneChatState, reducePaneChat } from '@shared/domain/pane-chat'
import {
  PaneAgentEvent,
  PaneSessionNotice,
  PaneSetupProgress,
  PaneToolCallUpdated
} from '@shared/ipc/contract'
import { describe, expect, it } from 'vitest'
import { turnProgressSignature } from './turn-progress'

const PANE = '00000000-0000-4000-8000-000000000000'

const loading: PaneChatState = { ...emptyPaneChatState, isLoading: true }

const startAgent = (state: PaneChatState, toolCallId: string): PaneChatState =>
  reducePaneChat(
    state,
    PaneAgentEvent.make({
      paneId: PANE,
      agentEvent: ToolCallStarted.make({ toolCallId, toolName: 'Agent' })
    })
  )

const update = (
  state: PaneChatState,
  toolCallId: string,
  fields: { readonly detail?: string; readonly elapsedSeconds?: number }
): PaneChatState =>
  reducePaneChat(state, PaneToolCallUpdated.make({ paneId: PANE, toolCallId, ...fields }))

const signaturesAfterEach = (
  initial: PaneChatState,
  steps: ReadonlyArray<(state: PaneChatState) => PaneChatState>
): ReadonlyArray<string> => {
  const signatures = [turnProgressSignature(initial)]
  steps.reduce((state, step) => {
    const next = step(state)
    signatures.push(turnProgressSignature(next))
    return next
  }, initial)
  return signatures
}

const expectEveryStepToChange = (signatures: ReadonlyArray<string>): void => {
  signatures.slice(1).forEach((signature, index) => {
    expect(signature).not.toBe(signatures[index])
  })
}

const SIXTY_SECONDS_OF_UPDATES_EVERY_TEN = [10, 20, 30, 40, 50, 60]

describe('turnProgressSignature', () => {
  it('changes on every detail update to a running sub-agent call', () => {
    const running = startAgent(loading, 'toolu_a')

    const signatures = signaturesAfterEach(
      running,
      SIXTY_SECONDS_OF_UPDATES_EVERY_TEN.map(
        (seconds) => (state) =>
          update(state, 'toolu_a', { detail: `Explore, ${seconds / 10} tools` })
      )
    )

    expectEveryStepToChange(signatures)
  })

  it('changes when a sub-agent that is not the last part reports progress', () => {
    const twoRunning = startAgent(startAgent(loading, 'toolu_a'), 'toolu_b')

    const signatures = signaturesAfterEach(
      twoRunning,
      SIXTY_SECONDS_OF_UPDATES_EVERY_TEN.map(
        (seconds) => (state) =>
          update(state, 'toolu_a', { detail: `Explore, ${seconds / 10} tools` })
      )
    )

    expectEveryStepToChange(signatures)
  })

  it('changes on every elapsed-seconds update to a running call', () => {
    const running = startAgent(loading, 'toolu_a')

    const signatures = signaturesAfterEach(
      running,
      SIXTY_SECONDS_OF_UPDATES_EVERY_TEN.map(
        (elapsedSeconds) => (state) => update(state, 'toolu_a', { elapsedSeconds })
      )
    )

    expectEveryStepToChange(signatures)
  })

  it('changes when a running call reports progress after a notice followed it', () => {
    const noticeAfterCall = reducePaneChat(
      startAgent(loading, 'toolu_a'),
      PaneSessionNotice.make({ paneId: PANE, text: 'Approaching the usage limit' })
    )

    const after = update(noticeAfterCall, 'toolu_a', { detail: 'Explore, 1 tools' })

    expect(turnProgressSignature(after)).not.toBe(turnProgressSignature(noticeAfterCall))
  })

  it('stays the same when an update repeats the current detail', () => {
    const reported = update(startAgent(loading, 'toolu_a'), 'toolu_a', {
      detail: 'Explore, 1 tools'
    })

    const repeated = update(reported, 'toolu_a', { detail: 'Explore, 1 tools' })

    expect(turnProgressSignature(repeated)).toBe(turnProgressSignature(reported))
  })

  it('stays the same for an event that is not progress', () => {
    const running = startAgent(loading, 'toolu_a')

    const afterSetup = reducePaneChat(running, PaneSetupProgress.make({ paneId: PANE, steps: [] }))

    expect(turnProgressSignature(afterSetup)).toBe(turnProgressSignature(running))
  })
})
