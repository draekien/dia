// @vitest-environment jsdom

import type { PaneChatState } from '@dia/renderer-plugin'
import { AgentName, ProjectId, type Workspace } from '@shared/domain/project'
import { cleanup, render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Chat } from './chat'

const PANE = '00000000-0000-4000-8000-000000000101'

const state = vi.hoisted(() => ({
  view: { _tag: 'TabView', paneId: '00000000-0000-4000-8000-000000000101' } as {
    _tag: string
    paneId?: string
  },
  reports: [] as Array<{ target: unknown; tag: string; payload: unknown }>,
  workspace: undefined as Workspace | undefined,
  messages: [] as PaneChatState['messages']
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  return {
    ...original,
    useView: () => state.view,
    callHost: (target: unknown, rpc: { _tag: string }, payload: unknown) =>
      Effect.sync(() => {
        state.reports.push({ target, tag: rpc._tag, payload })
      }),
    useWorkspace: () => state.workspace,
    useTabOpenedFromNewAgent: () => false,
    paneChatAtom: () =>
      Atom.make(AsyncResult.success({ ...original.emptyPaneChatState, messages: state.messages }))
  }
})

const archivedWorkspace = (): Workspace => ({
  projects: [
    {
      project: {
        projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'repo',
        isGitRepo: true
      },
      tabs: [
        {
          name: AgentName.make('old-heron'),
          config: {
            paneId: PANE,
            cwd: '/worktrees/old-heron',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: true
        }
      ]
    }
  ],
  visibleTab: PANE
})

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal('dia', { plugins: { onStatusChanged: () => () => {} } })
  state.view = { _tag: 'TabView', paneId: PANE }
  state.reports = []
  state.workspace = archivedWorkspace()
  state.messages = [
    { id: 'u1', role: 'user', parts: [{ type: 'text', content: 'Fix the anchor' }] }
  ]
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Chat for an archived tab', () => {
  it('shows the transcript with no composer and says it is read-only', () => {
    render(<Chat />)

    expect([
      document.body.textContent?.includes('Fix the anchor'),
      document.body.textContent?.includes('This thread is archived. Its transcript is read-only.'),
      screen.queryByRole('textbox')
    ]).toEqual([true, true, null])
  })

  it('says the transcript is empty when the agent has no stored conversation', () => {
    state.messages = []
    render(<Chat />)

    expect(document.body.textContent).toContain('This thread is archived. Its transcript is empty.')
  })
})

describe('Chat rail category report', () => {
  it('reports the session rail categories to the dia-chat host while it shows nothing for its view', () => {
    state.view = { _tag: 'PageView' }

    render(<Chat />)

    expect(state.reports).toEqual([
      { target: 'dia-chat', tag: 'ReportRailCategories', payload: { categories: [] } }
    ])
  })
})
