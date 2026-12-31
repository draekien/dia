// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList } from '@dia/renderer-plugin'
import type { View } from '@dia-plugin/dia-workspace/ui'
import type { ProjectEntry, Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import commandPalette from '../dia-command-palette/renderer'
import worktrees from '../dia-worktrees/renderer'
import {
  type BreadcrumbEntry,
  BreadcrumbsSlot,
  type HeaderAction,
  HeaderActionsSlot,
  WindowStatusSlot
} from './slots'
import { TabHeader } from './tab-header'

const shown = vi.hoisted(() => ({
  view: undefined as View | undefined,
  workspace: undefined as Workspace | undefined
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  useServiceAtom: (_key: unknown, select: (ui: unknown) => unknown) =>
    select({ view: shown.view, workspace: shown.workspace })
}))

const PROJECT_ID = ProjectId.make('00000000-0000-4000-8000-000000000001')
const PANE = '00000000-0000-4000-8000-000000000101'
const WORKTREE = {
  path: 'F:/Dev/dia-worktrees/fix',
  branch: 'fix-anchor',
  sourceRepo: 'F:/Dev/dia'
}

const entry: ProjectEntry = {
  project: {
    projectId: PROJECT_ID,
    directory: 'F:/Dev/dia',
    directoryKey: 'f:/dev/dia',
    displayName: 'dia',
    isGitRepo: true
  },
  tabs: [
    {
      name: AgentName.make('fix-anchor'),
      config: {
        paneId: PANE,
        cwd: 'F:/Dev/dia',
        model: 'm',
        backend: 'dia-claude-code',
        thinkingLevel: 'adaptive',
        permissionMode: 'default',
        worktree: WORKTREE
      },
      archived: false
    }
  ]
}

const show = (view: View | undefined, workspace: Workspace | undefined = undefined) => {
  shown.view = view
  shown.workspace = workspace
  return render(<TabHeader />)
}

const layout: PluginSetup<PluginServices> = (ctx) => declareList(ctx, HeaderActionsSlot)

const adds =
  (...actions: ReadonlyArray<HeaderAction>): PluginSetup<PluginServices> =>
  (ctx) =>
    Effect.forEach(actions, (action) => addEntry(ctx, HeaderActionsSlot, action), {
      discard: true
    })

const button = (id: string, order: number): HeaderAction => ({
  id,
  order,
  component: ({ paneId }) => <button type="button">{`${id} for ${paneId ?? 'no thread'}`}</button>
})

const labels = () => screen.getAllByRole('button').map((each) => each.textContent)

beforeEach(() => startRendererRegistry({ layout }))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('TabHeader', () => {
  it('shows project then agent for a tab, marking the agent as the current page', () => {
    show({ _tag: 'TabView', paneId: PANE }, { projects: [entry], visibleTab: PANE })

    const crumbs = screen.getByRole('navigation', { name: 'breadcrumb' })
    expect(within(crumbs).getByText('dia')).toBeTruthy()
    expect(within(crumbs).getByText('fix-anchor').getAttribute('aria-current')).toBe('page')
  })

  it('shows only the tab name when a plugin owns the tab’s project', () => {
    const owned = { ...entry, project: { ...entry.project, owner: 'sample-plugin' } }
    show({ _tag: 'TabView', paneId: PANE }, { projects: [owned], visibleTab: PANE })

    const crumbs = screen.getByRole('navigation', { name: 'breadcrumb' })
    expect(within(crumbs).queryByText('dia')).toBeNull()
    expect(within(crumbs).getByText('fix-anchor').getAttribute('aria-current')).toBe('page')
  })

  it('shows New thread for the new-thread page', () => {
    show(
      { _tag: 'NewThreadView', draftId: '00000000-0000-4000-8000-0000000000aa' },
      { projects: [entry], visibleTab: null }
    )

    const crumbs = screen.getByRole('navigation', { name: 'breadcrumb' })
    expect(within(crumbs).getByText('New thread').getAttribute('aria-current')).toBe('page')
    expect(within(crumbs).queryByText('dia')).toBeNull()
  })

  it('shows no breadcrumb during startup but keeps the window status', async () => {
    await startRendererRegistry({
      layout: (ctx) => declareList(ctx, WindowStatusSlot),
      updater: (ctx) =>
        addEntry(ctx, WindowStatusSlot, {
          id: 'loading',
          order: 0,
          component: () => <span>loading</span>
        })
    })

    show(undefined, { projects: [entry], visibleTab: null })

    expect(screen.queryByRole('navigation', { name: 'breadcrumb' })).toBeNull()
    expect(screen.getByText('loading')).toBeTruthy()
  })
})

describe('header actions', () => {
  const openTab = () =>
    show({ _tag: 'TabView', paneId: PANE }, { projects: [entry], visibleTab: PANE })

  it('shows the buttons of every plugin by ascending order, before the window status', async () => {
    await startRendererRegistry({
      layout: (ctx) =>
        Effect.gen(function* () {
          yield* declareList(ctx, HeaderActionsSlot)
          yield* declareList(ctx, WindowStatusSlot)
          yield* addEntry(ctx, WindowStatusSlot, {
            id: 'status',
            order: 0,
            component: () => <span>window status</span>
          })
        }),
      chat: adds(button('panel', 30), button('width', 10)),
      deploys: adds(button('deploy', 20))
    })

    openTab()

    expect(labels()).toEqual([`width for ${PANE}`, `deploy for ${PANE}`, `panel for ${PANE}`])
    expect(
      screen
        .getByText(`panel for ${PANE}`)
        .compareDocumentPosition(screen.getByText('window status'))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it.each<{ readonly name: string; readonly view: View }>([
    { name: 'a page', view: { _tag: 'PageView' } as View },
    {
      name: 'the new-thread page',
      view: { _tag: 'NewThreadView', draftId: '00000000-0000-4000-8000-0000000000aa' }
    }
  ])('draws a button without a thread on $name', async ({ view }) => {
    await startRendererRegistry({ layout, deploys: adds(button('deploy', 10)) })

    show(view, { projects: [entry], visibleTab: null })

    expect(labels()).toEqual(['deploy for no thread'])
  })

  it('keeps the other buttons when one throws', async () => {
    const throws: HeaderAction = {
      id: 'broken',
      order: 10,
      component: () => {
        throw new Error('no deploys')
      }
    }
    await startRendererRegistry({
      layout,
      broken: adds(throws),
      deploys: adds(button('deploy', 20))
    })

    openTab()

    expect(screen.getByRole('button', { name: /broken plugin failed/ })).toBeTruthy()
    expect(screen.getByText(`deploy for ${PANE}`)).toBeTruthy()
  })

  it('draws a button that threw without a thread again once a thread is in view', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const needsThread: HeaderAction = {
      id: 'deploy',
      order: 10,
      component: ({ paneId }) => {
        if (paneId === undefined) throw new Error('no thread')
        return <button type="button">{`deploy for ${paneId}`}</button>
      }
    }
    await startRendererRegistry({ layout, deploys: adds(needsThread) })
    const { rerender } = show(
      { _tag: 'NewThreadView', draftId: '00000000-0000-4000-8000-0000000000aa' },
      { projects: [entry], visibleTab: null }
    )
    expect(screen.getByRole('button', { name: /deploys plugin failed/ })).toBeTruthy()

    shown.view = { _tag: 'TabView', paneId: PANE }
    rerender(<TabHeader />)

    expect(labels()).toEqual([`deploy for ${PANE}`])
  })

  it('drops a button when its plugin unloads', async () => {
    const registry = await startRendererRegistry({
      layout,
      deploys: adds(button('deploy', 10))
    })
    openTab()

    await act(() => Effect.runPromise(registry.unload('deploys')))

    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('window status entries', () => {
  const status = (id: string, order: number) => ({
    id,
    order,
    component: () => <span>{id}</span>
  })

  it('draws every entry by ascending order inside the window status', async () => {
    await startRendererRegistry({
      layout: (ctx) => declareList(ctx, WindowStatusSlot),
      updater: (ctx) =>
        Effect.gen(function* () {
          yield* addEntry(ctx, WindowStatusSlot, status('later', 20))
          yield* addEntry(ctx, WindowStatusSlot, status('sooner', 10))
        })
    })

    show(undefined)

    expect(screen.getByText('sooner').parentElement?.textContent).toBe('soonerlater')
  })
})

describe('the command palette button', () => {
  it('is the last window status entry', async () => {
    await startRendererRegistry({
      layout: (ctx) => declareList(ctx, WindowStatusSlot),
      'dia-command-palette': commandPalette,
      updater: (ctx) =>
        addEntry(ctx, WindowStatusSlot, {
          id: 'update',
          order: 20,
          component: () => <button type="button">Update</button>
        })
    })

    show(undefined)

    expect(labels().map((label) => label?.startsWith('Commands'))).toEqual([false, true])
  })
})

describe('breadcrumb entries', () => {
  const crumb = (id: string, order: number): BreadcrumbEntry => ({
    id,
    order,
    component: ({ paneId }) => <span>{`${id} ${paneId};`}</span>
  })
  const start = () =>
    startRendererRegistry({
      layout: (ctx) => declareList(ctx, BreadcrumbsSlot),
      tags: (ctx) =>
        Effect.gen(function* () {
          yield* addEntry(ctx, BreadcrumbsSlot, crumb('later', 20))
          yield* addEntry(ctx, BreadcrumbsSlot, crumb('sooner', 10))
        })
    })

  it('draws every entry by ascending order after the breadcrumb, for the tab in view', async () => {
    await start()

    show({ _tag: 'TabView', paneId: PANE }, { projects: [entry], visibleTab: PANE })

    const first = screen.getByText(`sooner ${PANE};`)
    expect(first.previousElementSibling).toBe(
      screen.getByRole('navigation', { name: 'breadcrumb' })
    )
    expect(first.nextElementSibling).toBe(screen.getByText(`later ${PANE};`))
  })

  it('draws no entry on the new-thread page, which has no tab', async () => {
    await start()

    show(
      { _tag: 'NewThreadView', draftId: '00000000-0000-4000-8000-0000000000aa' },
      { projects: [entry], visibleTab: null }
    )

    expect(screen.queryByText(/sooner/)).toBeNull()
  })
})

describe('worktree chip in the header', () => {
  const layoutWithBreadcrumbs: PluginSetup<PluginServices> = (ctx) =>
    declareList(ctx, BreadcrumbsSlot)
  const archived = { ...entry, tabs: entry.tabs.map((tab) => ({ ...tab, archived: true })) }
  const open = (project: ProjectEntry) =>
    show({ _tag: 'TabView', paneId: PANE }, { projects: [project], visibleTab: PANE })

  beforeEach(() => {
    const silent: () => unknown = new Proxy(() => {}, {
      get: () => silent,
      apply: () => silent
    })
    vi.stubGlobal('dia', silent)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows the worktree branch for an archived tab, which has no composer', async () => {
    await startRendererRegistry({ layout: layoutWithBreadcrumbs, 'dia-worktrees': worktrees })

    open(archived)

    expect(screen.getByTitle('F:/Dev/dia-worktrees/fix').textContent).toBe('fix-anchor')
  })

  it('leaves the branch of an open tab to the composer', async () => {
    await startRendererRegistry({ layout: layoutWithBreadcrumbs, 'dia-worktrees': worktrees })

    open(entry)

    expect(screen.getByRole('navigation', { name: 'breadcrumb' })).toBeTruthy()
    expect(screen.queryByTitle('F:/Dev/dia-worktrees/fix')).toBeNull()
  })

  it('shows no chip and no error while dia-worktrees is not loaded', async () => {
    await startRendererRegistry({ layout: layoutWithBreadcrumbs })

    open(archived)

    expect(screen.queryByText('fix-anchor', { selector: '[title]' })).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
