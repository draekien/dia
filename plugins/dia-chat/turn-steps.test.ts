import type { TextPart, ThinkingPart, ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { describe, expect, it } from 'vitest'
import { liveSection, sectionDurationMs, turnBlocks } from './turn-steps'

const text = (content: string, startedAt?: number): TextPart => ({
  type: 'text',
  content,
  ...(startedAt !== undefined ? { startedAt } : {})
})
const thinking = (startedAt?: number): ThinkingPart => ({
  type: 'thinking',
  content: 'weighing it',
  ...(startedAt !== undefined ? { startedAt } : {})
})
const tool = (toolCallId: string, startedAt?: number, endedAt?: number): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  name: 'Read',
  state: endedAt === undefined ? 'running' : 'done',
  ...(startedAt !== undefined ? { startedAt } : {}),
  ...(endedAt !== undefined ? { endedAt } : {})
})

describe('turnBlocks', () => {
  it('shows a turn with no steps as text only', () => {
    const answer = text('Done.')
    expect(turnBlocks([answer])).toEqual([answer])
  })

  it('shows every text part and collapses each run of consecutive steps separately', () => {
    const plan = text('Let me look.')
    const think = thinking()
    const read = tool('t1')
    const middle = text('Found it.')
    const edit = tool('t2')
    const answer = text('Fixed it.')
    expect(turnBlocks([plan, think, read, middle, edit, answer])).toEqual([
      plan,
      { type: 'steps', parts: [think, read] },
      middle,
      { type: 'steps', parts: [edit] },
      answer
    ])
  })

  it('records when the text after each section arrived', () => {
    const blocks = turnBlocks([tool('t1', 1_000), text('Found it.', 3_000), tool('t2', 4_000)])
    expect(blocks[0]).toMatchObject({ type: 'steps', followedAt: 3_000 })
    expect(blocks[2]).not.toHaveProperty('followedAt')
  })

  it('keeps one section when only blank text separates two steps', () => {
    const read = tool('t1')
    const edit = tool('t2')
    expect(turnBlocks([read, text('\n\n'), edit])).toEqual([{ type: 'steps', parts: [read, edit] }])
  })

  it('does not count a blank thinking part as a step', () => {
    const blank: ThinkingPart = { type: 'thinking', content: '' }
    const answer = text('Done.')
    expect(turnBlocks([blank, answer])).toEqual([answer])
  })
})

const agent = (toolCallId: string): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  name: 'Agent',
  state: 'running'
})

describe('turnBlocks with subagent calls', () => {
  it('lays out an Agent call as its own block between the sections around it', () => {
    const read = tool('t1')
    const explore = agent('a1')
    const edit = tool('t2')
    expect(turnBlocks([read, explore, edit])).toEqual([
      { type: 'steps', parts: [read] },
      explore,
      { type: 'steps', parts: [edit] }
    ])
  })

  it('lays out two Agent calls in a row as two blocks', () => {
    const explore = agent('a1')
    const audit = agent('a2')
    expect(turnBlocks([explore, audit])).toEqual([explore, audit])
  })
})

const preview = (toolCallId: string): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  name: 'mcp__dia__html_preview',
  state: 'done'
})
const previewsStandAlone = (part: ToolCallPart): boolean => part.name === 'mcp__dia__html_preview'

describe('turnBlocks with calls that stand alone', () => {
  it('lays out a call that stands alone as its own block between the sections around it', () => {
    const read = tool('t1')
    const chart = preview('p1')
    const edit = tool('t2')
    expect(turnBlocks([read, chart, edit], previewsStandAlone)).toEqual([
      { type: 'steps', parts: [read] },
      chart,
      { type: 'steps', parts: [edit] }
    ])
  })

  it('keeps the call inside its section when no predicate is given', () => {
    const read = tool('t1')
    const chart = preview('p1')
    const edit = tool('t2')
    expect(turnBlocks([read, chart, edit])).toEqual([{ type: 'steps', parts: [read, chart, edit] }])
  })
})

describe('liveSection', () => {
  it('is the last section when nothing but text follows it', () => {
    const blocks = turnBlocks([tool('t1'), text('Next.'), tool('t2'), text('Almost.')])
    expect(liveSection(blocks)).toEqual({ type: 'steps', parts: [tool('t2')] })
  })

  it('is undefined when a subagent call follows the last section', () => {
    expect(liveSection(turnBlocks([tool('t1'), agent('a1')]))).toBeUndefined()
  })

  it('is the section after a subagent call when one follows it', () => {
    expect(liveSection(turnBlocks([agent('a1'), tool('t2')]))).toEqual({
      type: 'steps',
      parts: [tool('t2')]
    })
  })

  it('is undefined when a call that stands alone ends the running turn', () => {
    expect(liveSection(turnBlocks([tool('t1'), preview('p1')], previewsStandAlone))).toBeUndefined()
  })

  it('is undefined for a turn with no section', () => {
    expect(liveSection(turnBlocks([text('Done.')]))).toBeUndefined()
  })
})

describe('sectionDurationMs', () => {
  it('runs from the first arrival to the arrival of the part after the section', () => {
    expect(
      sectionDurationMs({ type: 'steps', parts: [tool('t1', 1_000, 2_000)], followedAt: 9_000 })
    ).toBe(8_000)
  })

  it('ends at the text after the section even when a tool completes later', () => {
    expect(
      sectionDurationMs({ type: 'steps', parts: [tool('t1', 1_000, 60_000)], followedAt: 9_000 })
    ).toBe(8_000)
  })

  it('runs to the latest tool completion when nothing follows the section', () => {
    expect(
      sectionDurationMs({ type: 'steps', parts: [thinking(1_000), tool('t1', 2_000, 7_000)] })
    ).toBe(6_000)
  })

  it('is unknown for a section whose parts carry no times', () => {
    expect(sectionDurationMs({ type: 'steps', parts: [tool('t1')] })).toBeUndefined()
  })
})
