// @vitest-environment jsdom
// @effect-diagnostics newPromise:off -- the test holds an archive or delete call open with a manually resolved Promise.

import { SidebarProvider, TooltipProvider, wrapSlot } from '@dia/renderer-plugin'
import {
  NoActivity,
  type RunSummary,
  StatusIdle,
  StatusNeedsInput,
  StatusWorking,
  ToolUse
} from '@dia-plugin/dia-run-events/summaries'
import type { Tab, Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { HotkeyManager, HotkeysProvider } from '@tanstack/react-hotkeys'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { bridgedActions } from '../dia-workspace/ui.fake'
import { bindRetirementActions } from './background-retirement'
import { ThreadRowSlot } from './slots'
import { ThreadsSidebar } from './threads-sidebar'

const state = vi.hoisted(() => ({
  workspace: undefined as Workspace | undefined,
  summaries: new Map<string, RunSummary>(),
  lists: new Map<string, ReadonlyArray<unknown>>(),
  selectTab: (_paneId: string) => {},
  openPage: (_key: unknown) => {}
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  const { useProvided: readProvided } = original
  return {
    ...original,
    useList: (slot: { readonly name: string }) => state.lists.get(slot.name) ?? [],
    useServiceAtom: (key: { readonly name: string }, select: (ui: unknown) => unknown) =>
      key.name === 'workspaceUi'
        ? select({ workspace: state.workspace, view: undefined, drafts: [] })
        : state.summaries,
    useProvided: (key: { readonly name: string }) =>
      key.name === 'workspaceUi' ? { actions } : readProvided(key as never)
  }
})

const actions = bridgedActions({
  selectTab: (paneId) => state.selectTab(paneId),
  openPage: (key) => state.openPage(key)
})

bindRetirementActions(() => actions)

const paneId = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`

const tab = (n: number, name: string): Tab => ({
  name: AgentName.make(name),
  config: {
    paneId: paneId(n),
    cwd: '/repo',
    model: 'm',
    backend: 'dia-claude-code',
    thinkingLevel: 'adaptive',
    permissionMode: 'default'
  },
  archived: false
})

const entry = (n: number, displayName: string, tabs: ReadonlyArray<Tab>) => ({
  project: {
    projectId: ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`),
    directory: `/${displayName}`,
    directoryKey: `/${displayName}`,
    displayName,
    isGitRepo: true
  },
  tabs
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
  localStorage.clear()
  state.lists = new Map()
  state.selectTab = vi.fn()
  state.openPage = vi.fn()
  state.workspace = {
    projects: [
      entry(1, 'alpha', [tab(1, 'build'), tab(2, 'review')]),
      entry(2, 'beta', [tab(3, 'docs')])
    ],
    visibleTab: paneId(1)
  }
  state.summaries = new Map<string, RunSummary>([
    [
      paneId(1),
      {
        paneId: paneId(1),
        status: StatusWorking.make({}),
        activity: ToolUse.make({ tool: 'Edit', target: null })
      }
    ],
    [
      paneId(2),
      {
        paneId: paneId(2),
        status: StatusNeedsInput.make({ reason: 'Approve plan' }),
        activity: NoActivity.make({})
      }
    ],
    [paneId(3), { paneId: paneId(3), status: StatusIdle.make({}), activity: NoActivity.make({}) }]
  ])
})

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Harness({ initialOpen }: { readonly initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen)
  return (
    <TooltipProvider>
      <SidebarProvider open={open} onOpenChange={setOpen}>
        <ThreadsSidebar />
        <button type="button" onClick={() => setOpen(false)}>
          Collapse
        </button>
      </SidebarProvider>
    </TooltipProvider>
  )
}

const list = () => screen.getByRole('navigation', { name: 'Projects and threads' })
const tabStops = () => [...list().querySelectorAll<HTMLElement>('[tabindex="0"]')]
const rowNames = () =>
  [...list().querySelectorAll<HTMLElement>('[data-nav^="row:"]')].map((row) =>
    row.getAttribute('aria-label')
  )

describe('ThreadRowSlot', () => {
  const buttons = () => [...list().querySelectorAll<HTMLElement>('[data-nav^="row:"]')]
  const texts = () => buttons().map((row) => row.textContent)

  it('lets a plugin add to every thread row until it unloads, without renaming the rows', async () => {
    render(<Harness initialOpen />)
    const original = texts()
    const names = rowNames()

    const registry = await act(() =>
      startRendererRegistry({
        badge: (ctx) =>
          wrapSlot(ctx, ThreadRowSlot, ({ paneId: id, children }) => (
            <>
              {children}
              <span>{id.slice(-2)}</span>
            </>
          ))
      })
    )
    const badged = [texts(), rowNames()]
    await act(() => Effect.runPromise(registry.unload('badge')))

    expect(original).toHaveLength(3)
    expect(badged).toEqual([
      original.map((text, index) => `${text}${['01', '02', '03'][index]}`),
      names
    ])
    expect(texts()).toEqual(original)
  })
})

describe('ThreadsSidebar expanded', () => {
  it('has exactly one tab stop, the first group header, and the New agent actions are not tab stops', () => {
    render(<Harness initialOpen />)

    const stops = tabStops()

    expect(stops).toHaveLength(1)
    expect(stops[0].dataset.nav).toMatch(/^header:/)
    expect(screen.getByRole('button', { name: 'New thread in alpha' }).tabIndex).toBe(-1)
  })

  it('moves focus down from a header to the first row in tab order and back up with the arrow keys', () => {
    render(<Harness initialOpen />)
    const header = tabStops()[0]
    header.focus()

    fireEvent.keyDown(header, { key: 'ArrowDown' })
    const row = document.activeElement as HTMLElement

    expect(row.getAttribute('aria-label')).toMatch(/^build, /)

    fireEvent.keyDown(row, { key: 'ArrowUp' })

    expect(document.activeElement).toBe(header)
  })

  it('opens the rename field on F2', () => {
    render(<Harness initialOpen />)
    const row = screen.getByRole('button', { name: /^review, / })
    row.focus()

    fireEvent.keyDown(row, { key: 'F2' })

    expect(screen.getByRole('textbox', { name: 'Rename review' })).toBeTruthy()
  })

  it('logs Rename chosen from the row menu and whether the field it opens has focus', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: /^Rename/ }))

    expect(log.mock.calls.map((call) => call.slice(1))).toEqual(
      expect.arrayContaining([
        ['Chose Rename from the thread row menu', { paneId: paneId(3) }],
        ['Opened the thread rename field', { paneId: paneId(3), focused: true }]
      ])
    )
  })

  it('logs where focus went when the rename field loses it, and why the field closed', () => {
    render(<Harness initialOpen />)
    const row = screen.getByRole('button', { name: /^review, / })
    row.focus()
    fireEvent.keyDown(row, { key: 'F2' })
    const other = screen.getByRole('button', { name: /^docs, / })
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    act(() => other.focus())

    expect(log.mock.calls.map((call) => call.slice(1))).toEqual(
      expect.arrayContaining([
        [
          'The thread rename field lost focus',
          {
            paneId: paneId(2),
            relatedTarget: `button "${other.getAttribute('aria-label')}"`,
            windowFocused: true
          }
        ],
        ['Closed the thread rename field', { paneId: paneId(2), reason: 'blur', renamed: false }]
      ])
    )
  })

  it('marks the visible tab with aria-current', () => {
    render(<Harness initialOpen />)

    expect(screen.getByRole('button', { name: /^build, / }).getAttribute('aria-current')).toBe(
      'page'
    )
    expect(screen.getByRole('button', { name: /^docs, / }).getAttribute('aria-current')).toBeNull()
  })
})

describe('ThreadsSidebar row menu', () => {
  const menuEntry = (
    id: string,
    label: string,
    onSelect: (thread: { paneId: string }) => void
  ) => ({
    id,
    order: 1,
    label,
    onSelect,
    key: { plugin: 'dia-text-generation', id }
  })

  it('lists a contributed entry after Rename and calls it with the paneId of the row', () => {
    const onSelect = vi.fn()
    state.lists.set('threads.row-menu', [menuEntry('regenerate', 'Regenerate title', onSelect)])
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    const labels = screen.getAllByRole('menuitem').map((item) => item.textContent)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Regenerate title' }))

    expect([labels.slice(0, 3), onSelect.mock.calls]).toEqual([
      ['Show', 'RenameF2', 'Regenerate title'],
      [[{ paneId: paneId(3) }]]
    ])
  })

  it('lists contributed entries in the order the list gives them', () => {
    state.lists.set('threads.row-menu', [
      menuEntry('first', 'First entry', vi.fn()),
      menuEntry('second', 'Second entry', vi.fn())
    ])
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))

    expect(
      screen
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
        .slice(2, 4)
    ).toEqual(['First entry', 'Second entry'])
  })

  it('archives an agent without a worktree from the row menu without asking', () => {
    const bridge = { archiveTab: vi.fn(async () => null) }
    Object.assign(window, { dia: bridge })
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))

    expect([bridge.archiveTab.mock.calls, screen.queryByRole('alertdialog')]).toEqual([
      [[paneId(3)]],
      null
    ])
    Reflect.deleteProperty(window, 'dia')
  })

  it('archives a thread with a worktree from the row menu without asking', () => {
    const docs = tab(3, 'docs')
    const worktree = { path: '/trees/docs', branch: 'dia/docs', sourceRepo: '/beta' }
    state.workspace = {
      projects: [entry(2, 'beta', [{ ...docs, config: { ...docs.config, worktree } }])],
      visibleTab: paneId(3)
    }
    const bridge = { archiveTab: vi.fn(async () => null) }
    Object.assign(window, { dia: bridge })
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))

    expect([bridge.archiveTab.mock.calls, screen.queryByRole('alertdialog')]).toEqual([
      [[paneId(3)]],
      null
    ])
    Reflect.deleteProperty(window, 'dia')
  })

  it('mutes a thread while it archives, so it neither opens nor offers Archive or Delete', async () => {
    let finish: (reason: string | null) => void = () => undefined
    const bridge = {
      archiveTab: vi.fn(() => new Promise<string | null>((resolve) => (finish = resolve)))
    }
    Object.assign(window, { dia: bridge })
    render(<Harness initialOpen />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))

    const row = await screen.findByRole('button', { name: 'docs, Idle. Archiving…' })
    fireEvent.click(row)
    fireEvent.contextMenu(row)

    expect([
      row.getAttribute('aria-disabled'),
      vi.mocked(state.selectTab).mock.calls,
      screen.queryByRole('menuitem', { name: 'Archive' }),
      screen.queryByRole('menuitem', { name: 'Delete…' })
    ]).toEqual(['true', [], null, null])
    await act(async () => finish(null))
    Reflect.deleteProperty(window, 'dia')
  })

  it('does not open a thread that is archiving from Enter in the search box', async () => {
    let finish: (reason: string | null) => void = () => undefined
    Object.assign(window, {
      dia: { archiveTab: () => new Promise<string | null>((resolve) => (finish = resolve)) }
    })
    render(<Harness initialOpen />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    const search = screen.getByRole('searchbox', { name: 'Search threads and projects' })

    fireEvent.change(search, { target: { value: 'docs' } })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(vi.mocked(state.selectTab).mock.calls).toEqual([])
    await act(async () => finish(null))
    Reflect.deleteProperty(window, 'dia')
  })

  it('asks before deleting an agent', () => {
    render(<Harness initialOpen />)

    fireEvent.contextMenu(screen.getByRole('button', { name: /^docs, / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))

    expect(screen.getByRole('alertdialog').textContent).toContain('Delete docs?')
  })
})

describe('ThreadsSidebar without open threads', () => {
  const withoutOpenThreads = () => {
    const alpha = state.workspace?.projects[0]
    if (state.workspace === undefined || alpha === undefined) throw new Error('no workspace')
    state.workspace = {
      ...state.workspace,
      projects: [{ ...alpha, tabs: alpha.tabs.map((each) => ({ ...each, archived: true })) }]
    }
  }

  it('lists a project that has an open thread and not one that has none', () => {
    withoutOpenThreads()
    const beta = entry(2, 'beta', [tab(3, 'docs')])
    const gamma = entry(3, 'gamma', [])
    if (state.workspace === undefined) throw new Error('no workspace')
    state.workspace = { ...state.workspace, projects: [...state.workspace.projects, beta, gamma] }
    render(<Harness initialOpen />)

    const groups = within(list())
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-label'))

    expect(groups).toEqual(['beta'])
  })

  it('shows the empty state when no project has an open thread', () => {
    withoutOpenThreads()
    render(<Harness initialOpen />)

    expect([
      screen.getByText('No threads').getAttribute('data-slot'),
      screen.getByText('Threads you start appear here.').getAttribute('data-slot'),
      screen.queryByText('No projects yet')
    ]).toEqual(['empty-title', 'empty-description', null])
  })

  it('starts a thread from the empty state button', () => {
    withoutOpenThreads()
    const newThread = vi.spyOn(actions, 'newThread').mockImplementation(() => undefined)
    render(<Harness initialOpen />)

    fireEvent.click(within(list()).getByRole('button', { name: 'New thread' }))

    expect(newThread.mock.calls).toEqual([[]])
  })

  it('names the search instead when a search matches nothing', () => {
    render(<Harness initialOpen />)

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search threads and projects' }), {
      target: { value: 'zzz' }
    })

    expect(screen.getByText('No threads or projects match "zzz".')).toBeTruthy()
    expect(screen.queryByText('Threads you start appear here.')).toBeNull()
  })

  it('keeps the empty state during a search when no project has an open thread', () => {
    withoutOpenThreads()
    render(<Harness initialOpen />)

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search threads and projects' }), {
      target: { value: 'zzz' }
    })

    expect([
      screen.queryByText('Threads you start appear here.') !== null,
      screen.queryByText('No threads or projects match "zzz".')
    ]).toEqual([true, null])
  })

  it('hides the empty state while the sidebar is collapsed', () => {
    withoutOpenThreads()
    render(<Harness initialOpen={false} />)

    expect(screen.queryByText('No threads')).toBeNull()
  })
})

describe('ThreadsSidebar collapsed', () => {
  it('hides the no-projects prompt, which only fits the expanded sidebar', () => {
    state.workspace = { ...state.workspace, projects: [] } as Workspace
    render(<Harness initialOpen={false} />)

    expect(screen.queryByText('No projects yet')).toBeNull()
  })

  it('lists Meta first, then one dot per agent, with a separator before each project', () => {
    render(<Harness initialOpen={false} />)

    const sequence = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-menu-button"], [data-nav^="row:"], [data-slot="sidebar-separator"]'
      )
    ].map((node) => {
      if (node.dataset.slot === 'sidebar-separator') return 'separator'
      return node.dataset.nav?.startsWith('row:') ? 'agent' : 'meta'
    })

    expect(sequence).toEqual(['meta', 'separator', 'agent', 'agent', 'separator', 'agent'])
  })

  it('names each dot "project / agent, status, activity", in tab order', () => {
    render(<Harness initialOpen={false} />)

    expect(rowNames()).toEqual([
      'alpha / build, Working, Edit',
      'alpha / review, Needs input, Approve plan',
      'beta / docs, Idle, No activity yet'
    ])
  })

  it('shows the same text as a tooltip when a dot is focused', async () => {
    render(<Harness initialOpen={false} />)

    screen.getByRole('button', { name: 'beta / docs, Idle, No activity yet' }).focus()

    const tooltip = await waitFor(() => {
      const popup = document.querySelector('[data-slot="tooltip-content"]')
      expect(popup).not.toBeNull()
      return popup
    })
    expect(tooltip?.textContent).toBe('beta / docs, Idle, No activity yet')
  })

  it('has exactly one tab stop and it is an agent row', () => {
    render(<Harness initialOpen={false} />)

    const stops = tabStops()

    expect(stops).toHaveLength(1)
    expect(stops[0].dataset.nav).toMatch(/^row:/)
  })

  it('ignores an active search while collapsed', () => {
    render(<Harness initialOpen />)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search threads and projects' }), {
      target: { value: 'docs' }
    })
    expect(rowNames()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }))

    expect(rowNames()).toHaveLength(3)
  })

  it('expands the sidebar on Ctrl P', () => {
    render(<Harness initialOpen={false} />)
    const sidebar = () => document.querySelector<HTMLElement>('[data-slot="sidebar"]')

    fireEvent.keyDown(document, { key: 'p', ctrlKey: true })

    expect(sidebar()?.dataset.state).toBe('expanded')
  })

  it('stays collapsed on Ctrl+Shift+P', () => {
    render(<Harness initialOpen={false} />)
    const sidebar = () => document.querySelector<HTMLElement>('[data-slot="sidebar"]')

    fireEvent.keyDown(document, { key: 'P', ctrlKey: true, shiftKey: true })

    expect(sidebar()?.dataset.state).toBe('collapsed')
  })

  it('starts a thread on Ctrl N', () => {
    const newThread = vi.spyOn(actions, 'newThread').mockImplementation(() => undefined)
    render(<Harness initialOpen />)

    fireEvent.keyDown(document, { key: 'n', ctrlKey: true })

    expect(newThread.mock.calls).toEqual([[]])
  })

  it.each([
    ['mac', '⌘ P'],
    ['windows', 'Ctrl+P']
  ] as const)('labels the search shortcut for %s as %s', (platform, label) => {
    render(
      <HotkeysProvider defaultOptions={{ platform }}>
        <Harness initialOpen />
      </HotkeysProvider>
    )

    expect(screen.getByText(label).tagName).toBe('KBD')
  })
})

const assistantPage = (tab: string | null) => ({
  id: 'assistant',
  order: 10.5,
  label: 'Assistant',
  icon: () => null,
  component: () => null,
  tab: Atom.make<string | null>(tab),
  key: { plugin: 'sample-plugin', id: 'assistant' }
})

describe('ThreadsSidebar page entries', () => {
  it('selects the tab a page entry names and shows that tab’s status', () => {
    state.lists.set('layout.pages', [assistantPage(paneId(2))])
    render(<Harness initialOpen />)

    fireEvent.click(screen.getByRole('button', { name: 'Assistant, Needs input' }))

    expect(state.selectTab).toHaveBeenCalledWith(paneId(2))
  })

  it('opens the page of an entry that names no tab', () => {
    const page = assistantPage(null)
    state.lists.set('layout.pages', [page])
    render(<Harness initialOpen />)

    fireEvent.click(screen.getByRole('button', { name: 'Assistant' }))

    expect(state.openPage).toHaveBeenCalledWith(page.key)
  })
})

describe('ThreadsSidebar sections', () => {
  const section = {
    id: 'agents',
    order: 10,
    component: ({ iconMode }: { readonly iconMode: boolean }) => (
      <p>{iconMode ? 'agents as dots' : 'agents as rows'}</p>
    ),
    key: { plugin: 'sample-plugin', id: 'agents' }
  }

  it('draws each section between the pages and the Threads label', () => {
    state.lists.set('layout.sections', [section])
    render(<Harness initialOpen />)

    const order = [screen.getByText('agents as rows'), screen.getByText('Threads')]
    expect(
      order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('tells a section the sidebar is collapsed to its rail', () => {
    state.lists.set('layout.sections', [section])
    render(<Harness initialOpen={false} />)

    expect(screen.getByText('agents as dots')).toBeTruthy()
  })
})

describe('ThreadsSidebar selection', () => {
  beforeEach(() => {
    state.workspace = {
      projects: [
        entry(1, 'alpha', [tab(1, 'build'), tab(2, 'review'), tab(4, 'tests')]),
        entry(2, 'beta', [tab(3, 'docs')])
      ],
      visibleTab: paneId(1)
    }
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'dia')
  })

  const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, `) })
  const header = (name: string) =>
    screen.getByRole('button', { name: new RegExp(`^${name}, \\d+ threads?`) })
  const selectedNames = () =>
    rowNames()
      .filter((label) => label?.endsWith(', selected'))
      .map((label) => label?.split(',')[0])

  it('toggles a row into the selection on Ctrl-click without showing its thread', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })

    expect([selectedNames(), vi.mocked(state.selectTab).mock.calls]).toEqual([['tests'], []])
  })

  it('removes a selected row from the selection on a second Ctrl-click', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(row('build'), { ctrlKey: true })
    fireEvent.click(row('tests'), { ctrlKey: true })

    expect(selectedNames()).toEqual(['build'])
  })

  it('selects every row from the anchor to a Shift-clicked row of the same project', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('build'))
    fireEvent.click(row('tests'), { shiftKey: true })

    expect(selectedNames()).toEqual(['build', 'review', 'tests'])
  })

  it('selects only the Shift-clicked row when the anchor is in another project', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('review'))
    fireEvent.click(row('docs'), { shiftKey: true })

    expect(selectedNames()).toEqual(['docs'])
  })

  it('leaves a row that is being archived out of a Shift-click range', async () => {
    let finish: (reason: string | null) => void = () => undefined
    Object.assign(window, {
      dia: { archiveTab: () => new Promise<string | null>((resolve) => (finish = resolve)) }
    })
    render(<Harness initialOpen />)
    fireEvent.contextMenu(row('review'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))

    fireEvent.click(row('build'))
    fireEvent.click(row('tests'), { shiftKey: true })

    expect(selectedNames()).toEqual(['build', 'tests'])
    await act(async () => finish(null))
  })

  it('clears the selection on a plain click', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(row('build'))

    expect(selectedNames()).toEqual([])
  })

  it('clears the selection on Escape', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.keyDown(row('tests'), { key: 'Escape' })

    expect(selectedNames()).toEqual([])
  })

  it('clears the selection when the search changes', () => {
    render(<Harness initialOpen />)
    const search = screen.getByRole('searchbox', { name: 'Search threads and projects' })

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.change(search, { target: { value: 'a' } })
    fireEvent.change(search, { target: { value: '' } })

    expect(selectedNames()).toEqual([])
  })

  it('clears the selection when its own project collapses, and keeps it when another does', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(header('beta'))
    const afterOtherCollapsed = selectedNames()
    fireEvent.click(header('alpha'))
    fireEvent.click(header('alpha'))

    expect([afterOtherCollapsed, selectedNames()]).toEqual([['tests'], []])
  })

  it('offers only Archive 2 threads… on a row of a selection of 2', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(row('build'), { ctrlKey: true })
    fireEvent.contextMenu(row('tests'))

    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Archive 2 threads…'
    ])
  })

  it('keeps the normal menu on a row outside the selection', () => {
    render(<Harness initialOpen />)

    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(row('build'), { ctrlKey: true })
    fireEvent.contextMenu(row('review'))

    expect(
      screen
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
        .slice(0, 2)
    ).toEqual(['Show', 'RenameF2'])
  })

  it('archives the selected threads after the summary dialog and clears the selection', async () => {
    const archiveTab = vi.fn(async (_paneId: string) => 'Locked')
    Object.assign(window, { dia: { archiveTab } })
    render(<Harness initialOpen />)
    fireEvent.click(row('tests'), { ctrlKey: true })
    fireEvent.click(row('build'), { ctrlKey: true })
    fireEvent.contextMenu(row('tests'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive 2 threads…' }))

    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Archive 2 threads' }))
    )

    await waitFor(() => expect(archiveTab).toHaveBeenCalledTimes(2))
    expect([archiveTab.mock.calls, selectedNames()]).toEqual([[[paneId(4)], [paneId(1)]], []])
  })

  it('selects every shown row of a project from Select all threads', () => {
    render(<Harness initialOpen />)

    fireEvent.contextMenu(header('alpha'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Select all threads' }))

    expect(selectedNames()).toEqual(['build', 'review', 'tests'])
  })

  it('disables Select all threads on a collapsed project', () => {
    render(<Harness initialOpen />)

    fireEvent.click(header('alpha'))
    fireEvent.contextMenu(header('alpha'))

    expect(
      screen.getByRole('menuitem', { name: 'Select all threads' }).getAttribute('aria-disabled')
    ).toBe('true')
  })

  it('offers Archive all with the count only for a project with 2 or more threads', () => {
    render(<Harness initialOpen />)

    fireEvent.contextMenu(header('alpha'))
    const alpha = screen.queryByRole('menuitem', { name: 'Archive all 3 threads…' }) !== null
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    cleanup()
    render(<Harness initialOpen />)
    fireEvent.contextMenu(header('beta'))
    const beta = screen.queryByRole('menuitem', { name: /^Archive all/ }) !== null

    expect([alpha, beta]).toEqual([true, false])
  })

  it('keeps Ctrl-click on a Meta row a plain click that shows its thread', () => {
    const creator: Tab = { ...tab(5, 'creator'), owner: 'dia-creator' }
    state.workspace = {
      projects: [entry(1, 'alpha', [tab(1, 'build'), creator])],
      visibleTab: null
    }
    state.lists.set('threads.metaSources', [
      {
        id: 'creator',
        order: 1,
        owner: 'dia-creator',
        newThreadLabel: 'New Creator thread',
        newThread: vi.fn(),
        key: { plugin: 'dia-creator', id: 'creator' }
      }
    ])
    render(<Harness initialOpen />)

    fireEvent.click(row('creator'), { ctrlKey: true })

    expect([selectedNames(), vi.mocked(state.selectTab).mock.calls]).toEqual([[], [[paneId(5)]]])
  })
})
