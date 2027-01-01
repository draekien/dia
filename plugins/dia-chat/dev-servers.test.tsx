// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DevServerList } from './dev-servers'

afterEach(cleanup)

const task = (taskId: string, urls?: ReadonlyArray<string>) => ({
  taskId,
  description: `task ${taskId}`,
  kind: 'command' as const,
  ...(urls === undefined ? {} : { urls })
})

describe('DevServerList', () => {
  it('renders nothing while no task has printed a URL', () => {
    const { container } = render(<DevServerList tasks={[task('a1'), task('b1', [])]} />)
    expect(container.childNodes).toHaveLength(0)
  })

  it('links each server by host and port, opening outside the app window', () => {
    render(
      <DevServerList
        tasks={[
          task('b1', ['http://localhost:5173/']),
          task('b2', ['http://127.0.0.1:8888/tree?token=abc'])
        ]}
      />
    )
    expect(
      screen
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('target')])
    ).toEqual([
      ['localhost:5173', 'http://localhost:5173/', '_blank'],
      ['127.0.0.1:8888', 'http://127.0.0.1:8888/tree?token=abc', '_blank']
    ])
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'Server',
      'Server'
    ])
  })

  it('links a server reported by two tasks once', () => {
    render(
      <DevServerList
        tasks={[
          task('b1', ['http://localhost:5173/']),
          task('b2', ['http://localhost:5173/health'])
        ]}
      />
    )
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('shows the port of a server on the default port', () => {
    render(<DevServerList tasks={[task('b1', ['http://localhost/'])]} />)
    expect(screen.getByRole('link').textContent).toBe('localhost')
  })
})
