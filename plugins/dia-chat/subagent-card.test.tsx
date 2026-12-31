// @vitest-environment jsdom
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SubagentCard } from './subagent-card'
import { type Subagent, subagentOf } from './subagents'

afterEach(cleanup)

const STARTED_AT = 1_000_000

const subagent = (fields: Partial<ToolCallPart> = {}, nowMs?: number): Subagent => {
  const shown = subagentOf(
    {
      type: 'tool-call',
      toolCallId: 'agent-1',
      name: 'Agent',
      state: 'running',
      input: { description: 'Explore auth flow', subagent_type: 'Explore' },
      ...fields
    },
    nowMs
  )
  if (shown === undefined) throw new Error('expected a subagent')
  return shown
}

describe('SubagentCard', () => {
  it('shows a running subagent’s description, type, facts and latest action', () => {
    const running = subagent(
      {
        startedAt: STARTED_AT,
        subagentSteps: [
          {
            type: 'tool-call',
            toolCallId: 'g1',
            name: 'Grep',
            state: 'running',
            input: { pattern: 'resumeSessionAt' }
          }
        ]
      },
      STARTED_AT + 42_000
    )
    render(<SubagentCard subagent={running} />)

    expect(screen.getByText('Explore auth flow')).toBeTruthy()
    expect(screen.getByText('Explore')).toBeTruthy()
    expect(screen.getByText('Running, 1 tool, 42s')).toBeTruthy()
    expect(screen.getByText('Grep')).toBeTruthy()
    expect(screen.getByText('resumeSessionAt')).toBeTruthy()
  })

  it('shows a failed subagent’s failure line without any click', () => {
    render(
      <SubagentCard
        subagent={subagent({ state: 'done', isError: true, output: 'Bash was denied\nmore' })}
      />
    )

    expect(screen.getByText('Failed: Bash was denied')).toBeTruthy()
    expect(screen.getByText('Failed')).toBeTruthy()
  })

  it('shows the first line of a finished subagent’s result', () => {
    render(<SubagentCard subagent={subagent({ state: 'done', output: 'It printed hi.\nDone.' })} />)

    expect(screen.getByText('It printed hi.')).toBeTruthy()
  })

  it('is a button that opens the subagent when given onOpen', () => {
    const onOpen = vi.fn()
    render(<SubagentCard subagent={subagent()} onOpen={onOpen} />)

    fireEvent.click(screen.getByRole('button', { name: /Explore auth flow/ }))

    expect(onOpen).toHaveBeenCalledWith('agent-1')
  })

  it('marks the card the panel shows as current', () => {
    render(<SubagentCard subagent={subagent()} onOpen={() => {}} selected />)

    expect(screen.getByRole('button').getAttribute('aria-current')).toBe('true')
  })

  it('is not a button without onOpen, as in an archived transcript', () => {
    render(<SubagentCard subagent={subagent()} />)

    expect(screen.queryByRole('button')).toBeNull()
  })
})
