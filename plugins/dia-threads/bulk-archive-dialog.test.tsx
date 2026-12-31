// @vitest-environment jsdom

import type { Tab } from '@dia-plugin/dia-workspace/workspace'
import { AgentName } from '@dia-plugin/dia-workspace/workspace'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bridgedActions } from '../dia-workspace/ui.fake'
import { bindRetirementActions } from './background-retirement'
import { BulkArchiveDialog } from './bulk-archive-dialog'

bindRetirementActions(() => bridgedActions())

const pane = (n: number) => `00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`

const worktree = (name: string) => ({
  path: `F:/Dev/dia-worktrees/${name}`,
  branch: `dia/${name}`,
  sourceRepo: 'F:/Dev/dia'
})

const tab = (n: number, withWorktree: boolean): Tab => ({
  name: AgentName.make(`thread-${n}`),
  config: {
    paneId: pane(n),
    cwd: 'F:/Dev/dia',
    model: 'm',
    backend: 'dia-claude-code',
    thinkingLevel: 'adaptive',
    permissionMode: 'default',
    ...(withWorktree ? { worktree: worktree(`thread-${n}`) } : {})
  },
  archived: false
})

const renderDialog = (
  tabs: readonly [Tab, ...Array<Tab>],
  hidden = 0,
  handlers: { onConfirmed?: () => void; onClose?: () => void } = {}
) =>
  render(
    <BulkArchiveDialog
      tabs={tabs}
      hidden={hidden}
      onConfirmed={handlers.onConfirmed ?? (() => undefined)}
      onClose={handlers.onClose ?? (() => undefined)}
    />
  )

const dialogText = () => screen.getByRole('alertdialog').textContent ?? ''

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('BulkArchiveDialog', () => {
  it('counts the threads in the title and the archive button', () => {
    renderDialog([tab(1, false), tab(2, false), tab(3, false)])

    expect([
      screen.getByRole('heading').textContent,
      screen.queryByRole('button', { name: 'Archive 3 threads' }) !== null
    ]).toEqual(['Archive 3 threads?', true])
  })

  it('names a single thread in the singular', () => {
    renderDialog([tab(1, false)])

    expect(screen.getByRole('heading').textContent).toBe('Archive 1 thread?')
  })

  it('lists every worktree it deletes when every thread has one', () => {
    renderDialog([tab(1, true), tab(2, true)])

    expect([
      dialogText().includes('deletes their worktrees, with any uncommitted changes in them:'),
      screen.getAllByRole('listitem').map((item) => item.textContent)
    ]).toEqual([true, ['F:/Dev/dia-worktrees/thread-1', 'F:/Dev/dia-worktrees/thread-2']])
  })

  it('counts the threads whose worktree it deletes when only some have one', () => {
    renderDialog([tab(1, true), tab(2, false), tab(3, true)])

    expect(
      dialogText().includes(
        'dia stops these threads and deletes the worktrees of 2 of them, with any uncommitted changes:'
      )
    ).toBe(true)
  })

  it('lists no worktree when no thread has one', () => {
    renderDialog([tab(1, false), tab(2, false)])

    expect([
      dialogText().includes('dia stops these threads.'),
      screen.queryByRole('list', { name: 'Worktrees to delete' })
    ]).toEqual([true, null])
  })

  it('says how many of the threads the filters hide', () => {
    renderDialog([tab(1, false), tab(2, false)], 1)

    expect(dialogText().includes('This includes 1 thread hidden by your filters.')).toBe(true)
  })

  it('archives every thread and calls onConfirmed and onClose on confirm', async () => {
    const archiveTab = vi.fn(async () => null)
    Object.assign(window, { dia: { archiveTab, deleteTab: vi.fn() } })
    const onConfirmed = vi.fn()
    const onClose = vi.fn()
    renderDialog([tab(1, false), tab(2, true)], 0, { onConfirmed, onClose })

    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Archive 2 threads' }))
    )

    expect([
      archiveTab.mock.calls,
      onConfirmed.mock.calls.length,
      onClose.mock.calls.length
    ]).toEqual([[[pane(1)], [pane(2)]], 1, 1])
  })
})
