import {
  emptyPaneChatState,
  type PaneChatState,
  type SubagentStep,
  type SubagentToolCallPart,
  type ToolCallPart
} from '@dia/renderer-plugin'
import { describe, expect, it } from 'vitest'
import {
  anySubagentRunning,
  type Subagent,
  subagentFacts,
  subagentOf,
  subagentsIn
} from './subagents'

const STARTED_AT = 1_000_000

const agentCall = (fields: Partial<ToolCallPart> = {}): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 'agent-1',
  name: 'Agent',
  state: 'running',
  input: {
    description: 'Explore auth flow',
    subagent_type: 'Explore',
    prompt: 'Find where sessions resume.'
  },
  ...fields
})

const stepCall = (name: string, input: Record<string, unknown> = {}): SubagentToolCallPart => ({
  type: 'tool-call',
  toolCallId: `${name}-call`,
  name,
  state: 'done',
  input
})

const textStep = (content: string): SubagentStep => ({ type: 'text', content })
const thinkingStep: SubagentStep = { type: 'thinking', content: 'Which file first?' }

const subagent = (part: ToolCallPart, nowMs?: number): Subagent => {
  const result = subagentOf(part, nowMs)
  if (result === undefined) throw new Error('expected a subagent')
  return result
}

describe('subagentOf', () => {
  it('is undefined for a tool call that is not Agent', () => {
    expect(subagentOf(stepCall('Read'), STARTED_AT)).toBeUndefined()
  })

  it('is undefined for a text part', () => {
    expect(subagentOf({ type: 'text', content: 'Agent' }, STARTED_AT)).toBeUndefined()
  })

  it('reads the description, type and prompt from the Agent input', () => {
    const shown = subagent(agentCall())
    expect([shown.description, shown.subagentType, shown.prompt]).toEqual([
      'Explore auth flow',
      'Explore',
      'Find where sessions resume.'
    ])
  })

  it('names a call with no description input Subagent', () => {
    const shown = subagent(agentCall({ input: {} }))
    expect([shown.description, shown.subagentType, shown.prompt]).toEqual([
      'Subagent',
      undefined,
      undefined
    ])
  })

  it('counts only the tool calls among the steps', () => {
    const steps = [thinkingStep, stepCall('Grep'), textStep('Found it.'), stepCall('Read')]
    expect(subagent(agentCall({ subagentSteps: steps })).toolCount).toBe(2)
  })

  describe('while running', () => {
    it('times it from its start to nowMs', () => {
      expect(subagent(agentCall({ startedAt: STARTED_AT }), STARTED_AT + 42_000).elapsedMs).toBe(
        42_000
      )
    })

    it('has no time when nowMs is unknown', () => {
      expect(subagent(agentCall({ startedAt: STARTED_AT })).elapsedMs).toBeUndefined()
    })

    it('shows the time Claude Code reported when it exceeds the time since dia saw it start', () => {
      const reported = agentCall({ startedAt: STARTED_AT, elapsedSeconds: 30 })

      expect(subagent(reported, STARTED_AT + 5_000).elapsedMs).toBe(30_000)
    })

    it('shows the time since it started when that exceeds the time Claude Code reported', () => {
      const reported = agentCall({ startedAt: STARTED_AT, elapsedSeconds: 30 })

      expect(subagent(reported, STARTED_AT + 40_000).elapsedMs).toBe(40_000)
    })

    it('shows the time Claude Code reported when its start is unknown', () => {
      expect(subagent(agentCall({ elapsedSeconds: 30 }), STARTED_AT).elapsedMs).toBe(30_000)
    })

    it('shows its last tool call as the action line', () => {
      const grep = stepCall('Grep', { pattern: 'resumeSessionAt' })
      expect(subagent(agentCall({ subagentSteps: [thinkingStep, grep] })).line).toEqual({
        kind: 'action',
        step: grep
      })
    })

    it('shows Thinking when its last step is thinking', () => {
      const line = subagent(agentCall({ subagentSteps: [stepCall('Grep'), thinkingStep] })).line
      expect(line).toEqual({ kind: 'thinking' })
    })

    it('shows the first non-blank line of its last text step', () => {
      const line = subagent(
        agentCall({ subagentSteps: [textStep('\n  Reading store.ts\nnext')] })
      ).line
      expect(line).toEqual({ kind: 'text', text: 'Reading store.ts' })
    })

    it('has no line before its first step', () => {
      expect(subagent(agentCall()).line).toBeUndefined()
    })

    it('has no result even when the call carries output', () => {
      expect(subagent(agentCall({ output: 'partial' })).result).toBeUndefined()
    })
  })

  describe('when failed', () => {
    const failed = (output: string): ToolCallPart =>
      agentCall({ state: 'done', isError: true, output })

    it('shows Failed with the first line of its error', () => {
      const shown = subagent(failed('Bash was denied\nby the permission classifier'))
      expect([shown.status, shown.line]).toEqual([
        'failed',
        { kind: 'failure', text: 'Failed: Bash was denied' }
      ])
    })

    it('shows Failed alone when its error is blank', () => {
      expect(subagent(failed('')).line).toEqual({ kind: 'failure', text: 'Failed' })
    })

    it('keeps its whole error text as the result', () => {
      expect(subagent(failed('Bash was denied\nby the classifier')).result).toBe(
        'Bash was denied\nby the classifier'
      )
    })
  })

  describe('when done', () => {
    it('shows the first non-blank line of its result', () => {
      const shown = subagent(
        agentCall({ state: 'done', output: '\nThe command printed hi.\nDone.' })
      )
      expect([shown.status, shown.line]).toEqual([
        'done',
        { kind: 'result', text: 'The command printed hi.' }
      ])
    })

    it('has no line and no result when the turn end settled it with blank output', () => {
      const shown = subagent(agentCall({ state: 'done', output: '', isError: false }))
      expect([shown.status, shown.line, shown.result]).toEqual(['done', undefined, undefined])
    })

    it('times it from its start to its end, whatever nowMs is', () => {
      const done = agentCall({ state: 'done', startedAt: STARTED_AT, endedAt: STARTED_AT + 8_000 })
      expect(subagent(done, STARTED_AT + 60_000).elapsedMs).toBe(8_000)
    })

    it('has no time when it carries no end time', () => {
      const done = agentCall({ state: 'done', startedAt: STARTED_AT })
      expect(subagent(done, STARTED_AT + 60_000).elapsedMs).toBeUndefined()
    })

    it('has no time when restored from history without a start time', () => {
      expect(subagent(agentCall({ state: 'done' }), STARTED_AT).elapsedMs).toBeUndefined()
    })
  })
})

describe('subagentFacts', () => {
  const facts = (fields: Partial<Subagent>): string =>
    subagentFacts({ ...subagent(agentCall()), toolCount: 0, elapsedMs: undefined, ...fields })

  it('reads Running, the tool count and the time while running', () => {
    expect(facts({ status: 'running', toolCount: 7, elapsedMs: 42_000 })).toBe(
      'Running, 7 tools, 42s'
    )
  })

  it('reads Failed and the time in minutes and seconds when failed', () => {
    expect(facts({ status: 'failed', toolCount: 3, elapsedMs: 65_000 })).toBe(
      'Failed, 3 tools, 1m 5s'
    )
  })

  it('has no status word when done', () => {
    expect(facts({ status: 'done', toolCount: 2, elapsedMs: 8_000 })).toBe('2 tools, 8s')
  })

  it('says tool for a single tool call and leaves out an unknown time', () => {
    expect(facts({ status: 'done', toolCount: 1 })).toBe('1 tool')
  })

  it('leaves out the tool count when there were none', () => {
    expect(facts({ status: 'running' })).toBe('Running')
  })
})

describe('subagentsIn', () => {
  const stateOf = (...turns: ReadonlyArray<ReadonlyArray<ToolCallPart>>): PaneChatState => ({
    ...emptyPaneChatState,
    messages: turns.map((parts, index) => ({ id: `turn-${index}`, role: 'assistant', parts }))
  })

  it('lists every subagent across turns in transcript order, skipping other calls', () => {
    const state = stateOf(
      [agentCall({ toolCallId: 'a' }), stepCall('Read')],
      [agentCall({ toolCallId: 'b' })]
    )
    expect(subagentsIn(state, STARTED_AT).map((shown) => shown.toolCallId)).toEqual(['a', 'b'])
  })

  it('is empty for a thread with no subagents', () => {
    expect(subagentsIn(stateOf([stepCall('Read')]), STARTED_AT)).toEqual([])
  })

  it('reports a running subagent', () => {
    expect(anySubagentRunning(stateOf([agentCall({ state: 'done' }), agentCall()]))).toBe(true)
  })

  it('reports none running when every subagent is settled', () => {
    expect(anySubagentRunning(stateOf([agentCall({ state: 'done' }), stepCall('Read')]))).toBe(
      false
    )
  })
})
