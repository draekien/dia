// @vitest-environment jsdom

import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList, TooltipProvider } from '@dia/renderer-plugin'
import type { PaneChatState } from '@dia-plugin/dia-run-events/chat'
import type { RunSummary } from '@dia-plugin/dia-run-events/summaries'
import { RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import type { View } from '@dia-plugin/dia-workspace/ui'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { fakeWorkspaceUi, workspaceUiPlugin } from '../dia-workspace/ui.fake'
import worktrees from '../dia-worktrees/renderer'
import { Chat } from './chat'
import { type ComposerStatusEntry, ComposerStatusSlot } from './slots'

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
    callHost: (target: unknown, rpc: { _tag: string }, payload: unknown) =>
      Effect.sync(() => {
        state.reports.push({ target, tag: rpc._tag, payload })
      }),
    useTabOpenedFromNewAgent: () => false
  }
})

vi.mock('./pane-chat-atoms', async (importOriginal) => {
  const { emptyPaneChatState } = await import('@dia-plugin/dia-run-events/chat')
  return {
    ...(await importOriginal<typeof import('./pane-chat-atoms')>()),
    paneChatAtom: () =>
      Atom.make(AsyncResult.success({ ...emptyPaneChatState, messages: state.messages }))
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

const startWithWorkspace = (setups: Parameters<typeof startRendererRegistry>[0]) =>
  startRendererRegistry({
    ...setups,
    'dia-workspace': workspaceUiPlugin(
      fakeWorkspaceUi({
        workspace: () => state.workspace,
        view: () => state.view as View
      })
    )
  })

beforeEach(async () => {
  await startWithWorkspace({})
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
    render(<Chat openedFromNewThread={false} />)

    expect([
      document.body.textContent?.includes('Fix the anchor'),
      document.body.textContent?.includes('This thread is archived. Its transcript is read-only.'),
      screen.queryByRole('textbox')
    ]).toEqual([true, true, null])
  })

  it('says the transcript is empty when the agent has no stored conversation', () => {
    state.messages = []
    render(<Chat openedFromNewThread={false} />)

    expect(document.body.textContent).toContain('This thread is archived. Its transcript is empty.')
  })
})

describe('Chat for an open thread', () => {
  const WORKTREE = { path: '/worktrees/old-heron', branch: 'fix-anchor', sourceRepo: '/repo' }

  const openWorkspace = (worktree?: typeof WORKTREE): Workspace => {
    const archived = archivedWorkspace()
    return {
      ...archived,
      projects: archived.projects.map((entry) => ({
        ...entry,
        tabs: entry.tabs.map((tab) => ({
          ...tab,
          archived: false,
          config: { ...tab.config, ...(worktree === undefined ? {} : { worktree }) }
        }))
      }))
    }
  }

  const declaresStatus: PluginSetup<PluginServices> = (ctx) => declareList(ctx, ComposerStatusSlot)

  beforeEach(() => startWithWorkspace({ chat: declaresStatus, 'dia-worktrees': worktrees }))

  const show = () => {
    const silent: () => unknown = new Proxy(() => {}, {
      get: () => silent,
      apply: () => silent
    })
    vi.stubGlobal('dia', silent)
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <Chat openedFromNewThread={false} />
        </TooltipProvider>
      </QueryClientProvider>
    )
  }

  const heading = () => screen.queryByRole('heading', { level: 1 })
  const composer = () => screen.getByLabelText('Message dia')

  it('heads an empty thread with the project name as plain text', () => {
    state.workspace = openWorkspace()
    state.messages = []

    show()

    expect(heading()?.textContent).toBe('What are we building today in repo?')
    expect(heading()?.querySelector('button')).toBeNull()
    expect(screen.queryByText('repo', { exact: true })).toBeNull()
    expect(composer().getAttribute('placeholder')).toBe('Describe the work')
  })

  it('shows no heading or project line once the thread has a message', () => {
    state.workspace = openWorkspace(WORKTREE)

    show()

    expect(heading()).toBeNull()
    expect(screen.queryByText('repo', { exact: true })).toBeNull()
    expect(composer().getAttribute('placeholder')).toBe('Send a message, or type / for commands')
  })

  it.each([
    ['an empty thread', []],
    ['a thread with messages', undefined]
  ])('shows the worktree branch once, after the composer, on %s', (_, messages) => {
    state.workspace = openWorkspace(WORKTREE)
    if (messages !== undefined) state.messages = messages

    show()

    const branch = screen.getByText('fix-anchor')
    expect(branch.getAttribute('title')).toBe('/worktrees/old-heron')
    expect(composer().compareDocumentPosition(branch)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows no chip and no error while dia-worktrees is not loaded', async () => {
    await startWithWorkspace({ chat: declaresStatus })
    state.workspace = openWorkspace(WORKTREE)

    show()

    expect(composer()).toBeTruthy()
    expect(screen.queryByText('fix-anchor')).toBeNull()
    expect(screen.queryByRole('button', { name: /plugin failed/ })).toBeNull()
  })

  it('sends a permission answer to dia-runs for the thread and its request', async () => {
    const request = {
      _tag: 'PermissionRequest' as const,
      requestId: 'prompt-1',
      toolName: 'Bash',
      input: { command: 'ls' }
    }
    await startWithWorkspace({
      chat: declaresStatus,
      'dia-run-events': (ctx) =>
        ctx.provide(RunSummariesUiKey, {
          summaries: Atom.make(
            new Map([
              [PANE, { status: { _tag: 'StatusNeedsInput', request } } as unknown as RunSummary]
            ])
          )
        })
    })
    state.workspace = openWorkspace()
    show()
    const callWhenServed = vi.fn(async () => ({ _tag: 'Success', value: null }))
    vi.stubGlobal('dia', { plugins: { callWhenServed, onStatusChanged: () => () => {} } })

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))

    await vi.waitFor(() =>
      expect(callWhenServed.mock.calls).toEqual([
        [
          'dia-runs',
          'ResolvePermission',
          { runId: PANE, requestId: 'prompt-1', response: { _tag: 'Allow' } }
        ]
      ])
    )
  })

  it('draws every composer status entry by ascending order for the thread', async () => {
    const status = (id: string, order: number): ComposerStatusEntry => ({
      id,
      order,
      component: ({ paneId }) => <span>{`${id} ${paneId};`}</span>
    })
    await startWithWorkspace({
      chat: declaresStatus,
      tags: (ctx) =>
        Effect.gen(function* () {
          yield* addEntry(ctx, ComposerStatusSlot, status('later', 20))
          yield* addEntry(ctx, ComposerStatusSlot, status('sooner', 10))
        })
    })
    state.workspace = openWorkspace()

    show()

    expect(screen.getByText(`sooner ${PANE};`).nextElementSibling).toBe(
      screen.getByText(`later ${PANE};`)
    )
  })
})

describe('Chat rail category report', () => {
  it('reports the session rail categories to the dia-chat host while it shows nothing for its view', () => {
    state.view = { _tag: 'PageView' }

    render(<Chat openedFromNewThread={false} />)

    expect(state.reports).toEqual([
      { target: 'dia-chat', tag: 'ReportRailCategories', payload: { categories: [] } }
    ])
  })
})
