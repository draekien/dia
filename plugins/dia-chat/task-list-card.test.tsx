// @vitest-environment jsdom
import type { PaneMessage, ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { latestTodos, TaskList } from './task-list-card'

afterEach(cleanup)

let nextId = 0
const newId = () => `id-${nextId++}`

const todoWrite = (todos: unknown): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: newId(),
  name: 'TodoWrite',
  state: 'done',
  input: { todos }
})

const turn = (...parts: ToolCallPart[]): PaneMessage => ({
  id: newId(),
  role: 'assistant',
  parts
})

const readSchema = { content: 'Read the schema', status: 'completed' } as const
const writeMigration = { content: 'Write the migration', status: 'in_progress' } as const

describe('latestTodos', () => {
  it('is empty when the agent never wrote a task list', () => {
    expect(latestTodos([turn()])).toEqual([])
  })

  it('takes the last TodoWrite call across turns', () => {
    const messages = [turn(todoWrite([readSchema])), turn(todoWrite([readSchema, writeMigration]))]
    expect(latestTodos(messages)).toEqual([readSchema, writeMigration])
  })

  it('drops items without content or with an unknown status', () => {
    const messages = [
      turn(todoWrite([readSchema, { status: 'pending' }, { content: 'Ship', status: 'blocked' }]))
    ]
    expect(latestTodos(messages)).toEqual([readSchema])
  })

  it('keeps the previous task list while the next TodoWrite call has no input yet', () => {
    const inFlight: ToolCallPart = {
      type: 'tool-call',
      toolCallId: newId(),
      name: 'TodoWrite',
      state: 'running'
    }
    expect(latestTodos([turn(todoWrite([readSchema])), turn(inFlight)])).toEqual([readSchema])
  })

  it('is empty when the last TodoWrite call has no todo array', () => {
    expect(latestTodos([turn(todoWrite([readSchema])), turn(todoWrite('oops'))])).toEqual([])
  })
})

describe('TaskList', () => {
  it('renders nothing while it is empty', () => {
    const { container } = render(<TaskList todos={[]} />)
    expect(container.childNodes).toHaveLength(0)
  })

  it("labels each item Done, Now or Next by its status, in the agent's order", () => {
    const runChecks = { content: 'Run the checks', status: 'pending' } as const
    render(<TaskList todos={[readSchema, writeMigration, runChecks]} />)
    expect(
      screen
        .getAllByRole('term')
        .map((label) => [label.textContent, label.nextElementSibling?.textContent])
    ).toEqual([
      ['Done', 'Read the schema'],
      ['Now', 'Write the migration'],
      ['Next', 'Run the checks']
    ])
  })

  it('strikes through a completed item only', () => {
    render(<TaskList todos={[readSchema, writeMigration]} />)
    expect(
      ['Read the schema', 'Write the migration'].map((text) =>
        screen.getByText(text).classList.contains('line-through')
      )
    ).toEqual([true, false])
  })
})
