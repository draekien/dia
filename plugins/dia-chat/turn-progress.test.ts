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

const UPDATES_ONE_PER_TEN_SECONDS_FOR_A_MINUTE = [1, 2, 3, 4, 5, 6]

const expectEveryUpdateToChangeTheSignature = (
  initial: PaneChatState,
  updateAt: (state: PaneChatState, step: number) => PaneChatState
): void => {
  let state = initial
  for (const step of UPDATES_ONE_PER_TEN_SECONDS_FOR_A_MINUTE) {
    const next = updateAt(state, step)
    expect(turnProgressSignature(next)).not.toBe(turnProgressSignature(state))
    state = next
  }
}

describe('turnProgressSignature', () => {
  it.each([
    {
      name: 'a detail update to a running sub-agent call',
      initial: startAgent(loading, 'toolu_a'),
      updateAt: (state: PaneChatState, step: number) =>
        update(state, 'toolu_a', { detail: `Explore, ${step} tools` })
    },
    {
      name: 'a detail update to a sub-agent call that is not the last part',
      initial: startAgent(startAgent(loading, 'toolu_a'), 'toolu_b'),
      updateAt: (state: PaneChatState, step: number) =>
        update(state, 'toolu_a', { detail: `Explore, ${step} tools` })
    },
    {
      name: 'an elapsed-seconds update to a running call',
      initial: startAgent(loading, 'toolu_a'),
      updateAt: (state: PaneChatState, step: number) =>
        update(state, 'toolu_a', { elapsedSeconds: step * 10 })
    }
  ])('changes on every $name', ({ initial, updateAt }) => {
    expectEveryUpdateToChangeTheSignature(initial, updateAt)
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
