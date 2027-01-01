// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BackgroundTaskList } from './background-tasks'

afterEach(cleanup)

const watcher = { taskId: 'b1', description: 'Run the test watcher', kind: 'command' as const }
const reviewer = { taskId: 'a1', description: 'Review the diff', kind: 'other' as const }

describe('BackgroundTaskList', () => {
  it('renders nothing while the list is empty', () => {
    const { container } = render(<BackgroundTaskList tasks={[]} />)
    expect(container.childNodes).toHaveLength(0)
  })

  it('shows one Running line per task with its description, in the order given', () => {
    render(<BackgroundTaskList tasks={[watcher, reviewer]} />)
    expect(
      screen
        .getAllByRole('term')
        .map((label) => [label.textContent, label.nextElementSibling?.textContent])
    ).toEqual([
      ['Running', 'Run the test watcher'],
      ['Running', 'Review the diff']
    ])
  })
})
