import { AgentEvents } from '@dia-plugin/dia-agent-adapters/session'
import {
  emptyPaneChatState,
  type PaneChatState,
  reducePaneChat
} from '@dia-plugin/dia-run-events/chat'
import {
  PaneAgentEvent,
  PaneSessionNotice,
  PaneSetupProgress,
  PaneToolCallUpdated
} from '@dia-plugin/dia-run-events/events'
import { describe, expect, it } from 'vitest'
import { turnProgressSignature } from './turn-progress'

const { MessageUpdated, ToolCallCompleted, ToolCallStarted } = AgentEvents
type AgentEvent = AgentEvents.AgentEvent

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
  fields: {
    readonly detail?: string
    readonly elapsedSeconds?: number
    readonly inputBytes?: number
  }
): PaneChatState =>
  reducePaneChat(state, PaneToolCallUpdated.make({ paneId: PANE, toolCallId, ...fields }))

const fold = (state: PaneChatState, agentEvent: AgentEvent): PaneChatState =>
  reducePaneChat(state, PaneAgentEvent.make({ paneId: PANE, agentEvent }))

const startSubagentTool = (state: PaneChatState, toolCallId: string): PaneChatState =>
  fold(state, ToolCallStarted.make({ toolCallId, toolName: 'Bash', parentToolCallId: 'toolu_a' }))

const addSubagentText = (state: PaneChatState, itemId: string): PaneChatState =>
  fold(
    state,
    MessageUpdated.make({
      itemId,
      message: { role: 'assistant', content: 'Reading the reducer' },
      streaming: false,
      parentToolCallId: 'toolu_a'
    })
  )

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
      name: 'an input size update to a running call whose input streams',
      initial: startAgent(loading, 'toolu_a'),
      updateAt: (state: PaneChatState, step: number) =>
        update(state, 'toolu_a', { inputBytes: (step + 1) * 256 })
    },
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
    },
    {
      name: 'an elapsed-seconds update to a sub-agent’s running tool call',
      initial: startSubagentTool(startAgent(loading, 'toolu_a'), 'toolu_bash'),
      updateAt: (state: PaneChatState, step: number) =>
        update(state, 'toolu_bash', { elapsedSeconds: step * 10 })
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

  it('changes when a sub-agent adds a text step under its running Agent call', () => {
    const running = startAgent(loading, 'toolu_a')

    const withStep = addSubagentText(running, 's-1')

    expect(turnProgressSignature(withStep)).not.toBe(turnProgressSignature(running))
  })

  it('changes when a step arrives under a finished Agent call while the turn loads', () => {
    const agentDone = fold(
      startAgent(loading, 'toolu_a'),
      ToolCallCompleted.make({
        toolCallId: 'toolu_a',
        toolName: 'Agent',
        input: {},
        output: 'started in the background',
        isError: false
      })
    )
    const withFirstStep = addSubagentText(agentDone, 's-1')

    const withSecondStep = addSubagentText(withFirstStep, 's-2')

    expect(turnProgressSignature(withSecondStep)).not.toBe(turnProgressSignature(withFirstStep))
  })
})
