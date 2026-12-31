// @vitest-environment jsdom

import type { BranchList } from '@dia-plugin/dia-git/calls'
import type { WorktreeStart } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceMenu } from './workspace-menu'

const list: BranchList = {
  head: { _tag: 'OnBranch', branch: 'topic' },
  defaultBase: 'origin/main',
  branches: [
    { name: 'topic', remote: null },
    { name: 'origin/main', remote: 'origin' }
  ]
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const renderMenu = (worktree: WorktreeStart | null, configuredBase: string | null = null) => {
  const onWorktreeChange = vi.fn()
  render(
    <WorkspaceMenu
      directory="/repo"
      worktree={worktree}
      onWorktreeChange={onWorktreeChange}
      branches={{ _tag: 'Loaded', list }}
      onBranchesChanged={vi.fn()}
      configuredBase={configuredBase}
      busyThread={null}
    />
  )
  return onWorktreeChange
}

describe('WorkspaceMenu base', () => {
  it("names the repository's default base for a worktree with no base, without changing the choice", () => {
    const onWorktreeChange = renderMenu({ base: null })

    expect(document.body.textContent).toContain('Worktree from origin/main')
    expect(onWorktreeChange).not.toHaveBeenCalled()
  })

  it("names the repository's default base for a base the repository does not have", () => {
    renderMenu({ base: 'origin/develop' })

    expect(document.body.textContent).toContain('Worktree from origin/main')
  })

  it('names the checkout branch when the thread works in the checkout', () => {
    renderMenu(null)

    expect(screen.getByRole('button', { name: 'Workspace: topic' })).toBeTruthy()
  })

  it("starts from the project's configured base when the switch is turned on", () => {
    const onWorktreeChange = renderMenu(null, 'origin/feat/x')
    fireEvent.click(screen.getByRole('button', { name: 'Workspace: topic' }))

    fireEvent.click(screen.getByRole('switch'))

    expect(onWorktreeChange).toHaveBeenCalledWith({ base: 'origin/feat/x' })
  })
})
