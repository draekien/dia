import {
  emptyPaneChatState,
  type PaneChatState,
  type SubagentStep,
  type SubagentToolCallPart,
  type ToolCallPart
} from '@dia-plugin/dia-run-events/chat'
import { describe, expect, it } from 'vitest'
import {
  anySubagentRunning,
  type Subagent,
  subagentElapsedMs,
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

  describe('the result of a subagent that handed back its report', () => {
    const trailer =
      "\n\nagentId: a69d2bc97ef35f486 (use SendMessage with to: 'a69d2bc97ef35f486', summary: '<5-10 word recap>' to continue this agent)\n<usage>subagent_tokens: 82717\ntool_uses: 12\nduration_ms: 88692</usage>"
    const pointer = `This agent's report was delivered to you as a message from "a69d2bc97ef35f486" (its SubagentHandback call). Read it there; it is not repeated here.${trailer}`
    const handback = (input: Record<string, unknown>): SubagentToolCallPart => ({
      ...stepCall('SubagentHandback', input),
      output: '{"success":true,"message":"Report delivered to your caller."}'
    })
    const done = (output: string, steps: ReadonlyArray<SubagentStep> = []) =>
      subagent(agentCall({ state: 'done', output, subagentSteps: steps }))

    it('is the message of its SubagentHandback call, not the pointer the Agent tool returns', () => {
      const shown = done(pointer, [
        stepCall('Read'),
        handback({ message: 'Sessions resume in session.ts.\nSee resume().' })
      ])
      expect([shown.result, shown.line]).toEqual([
        'Sessions resume in session.ts.\nSee resume().',
        { kind: 'result', text: 'Sessions resume in session.ts.' }
      ])
    })

    it('is the message of the last SubagentHandback call when it handed back twice', () => {
      const shown = done(pointer, [handback({ message: 'First' }), handback({ message: 'Second' })])
      expect(shown.result).toBe('Second')
    })

    it('skips a hand-back whose kind is pause and takes the report before it', () => {
      const shown = done(pointer, [
        handback({ message: 'The report', kind: 'report' }),
        handback({ message: 'Waiting for input', kind: 'pause' })
      ])
      expect(shown.result).toBe('The report')
    })

    it('skips a no_report hand-back and falls back to the output without its trailer', () => {
      const shown = done(`Plain output${trailer}`, [handback({ message: 'x', kind: 'no_report' })])
      expect(shown.result).toBe('Plain output')
    })

    it('skips a hand-back with a blank message', () => {
      const shown = done(`Plain output${trailer}`, [handback({ message: '  ' })])
      expect(shown.result).toBe('Plain output')
    })

    it('is the output without the agentId and usage trailer when no hand-back arrived', () => {
      expect(done(`Report text${trailer}`).result).toBe('Report text')
    })

    it('keeps an agentId line that is part of the report and removes only the trailer', () => {
      const report = 'Found two agents.\nagentId: abc123 started first.\nThat is all.'
      expect(done(`${report}${trailer}`).result).toBe(report)
    })

    it('has no result and no line when only the pointer arrived', () => {
      const shown = done(pointer)
      expect([shown.result, shown.line]).toEqual([undefined, undefined])
    })

    it('keeps a failed subagent error text even when a hand-back step exists', () => {
      const shown = subagent(
        agentCall({
          state: 'done',
          isError: true,
          output: 'Agent crashed',
          subagentSteps: [handback({ message: 'Report' })]
        })
      )
      expect(shown.result).toBe('Agent crashed')
    })

    it('keeps the hand-back call among its steps and counts it as a tool', () => {
      const shown = done(pointer, [stepCall('Read'), handback({ message: 'Report' })])
      expect([shown.steps.length, shown.toolCount]).toEqual([2, 2])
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

describe('subagentElapsedMs', () => {
  it('times a running subagent from its start to nowMs', () => {
    expect(subagentElapsedMs(agentCall({ startedAt: STARTED_AT }), STARTED_AT + 42_000)).toBe(
      42_000
    )
  })

  it('times a done subagent from its start to its end, whatever nowMs is', () => {
    const done = agentCall({ state: 'done', startedAt: STARTED_AT, endedAt: STARTED_AT + 8_000 })
    expect(subagentElapsedMs(done, STARTED_AT + 60_000)).toBe(8_000)
  })

  it('shows the time Claude Code reported while running when it exceeds the time since the start', () => {
    const running = agentCall({ startedAt: STARTED_AT, elapsedSeconds: 90 })
    expect(subagentElapsedMs(running, STARTED_AT + 5_000)).toBe(90_000)
  })

  it('has no time when the start is unknown and Claude Code reported none', () => {
    expect(subagentElapsedMs(agentCall(), STARTED_AT)).toBeUndefined()
  })
})
