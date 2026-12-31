// @vitest-environment jsdom
// @effect-diagnostics newPromise:off -- the test holds a bridge call open with a manually resolved Promise.

import { addEntry, changeEntry, fillSlot, SingleSlot, Slot, wrapSlot } from '@dia/renderer-plugin'
import { SidebarSlot } from '@dia-plugin/dia-layout/slots'
import { RegistryProvider } from '@effect/atom-react'
import type { ActivityInfoJson } from '@shared/ipc/contract'
import type { PluginInfo } from '@shared/plugin/manifest'
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutAtoms,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { Effect } from 'effect'
import { HammerIcon } from 'lucide-react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { setShippedPlugins } from '../../src/renderer/src/lib/slot-contributions'
import { PluginSettings } from './plugin-settings'
import settings from './renderer'
import { PluginPageActionsSlot } from './slots'

const render = (ui: ReactElement) => renderWithoutAtoms(ui, { wrapper: RegistryProvider })

const info = (name: string, overrides: Partial<PluginInfo> = {}): PluginInfo => ({
  name,
  category: 'feature',
  origin: 'default',
  root: `plugins/${name}`,
  status: { _tag: 'Loaded' },
  memoryBytes: 0,
  provides: [],
  ...overrides
})

const DUE_AT = '2026-10-26T14:00:00.000Z'

const modelList = (status: ActivityInfoJson['status']): ActivityInfoJson => ({
  plugin: 'claude-code',
  id: 'models',
  label: 'Model list',
  status
})

const installBridge = (
  initial: ReadonlyArray<PluginInfo>,
  initialActivities: ReadonlyArray<ActivityInfoJson> = []
) => {
  let current = initial
  let currentActivities = initialActivities
  const listeners = new Set<(event: { readonly name: string }) => void>()
  const activityListeners = new Set<() => void>()
  const bridge = {
    activities: {
      list: vi.fn(async () => currentActivities),
      run: vi.fn(async (_plugin: string, _id: string) => null),
      onChanged: vi.fn((listener: () => void) => {
        activityListeners.add(listener)
        return () => activityListeners.delete(listener)
      })
    },
    pickDirectory: vi.fn(async () => '/work/chat' as string | null),
    plugins: {
      onStatusChanged: vi.fn((listener: (event: { readonly name: string }) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }),
      list: vi.fn(async () => current),
      load: vi.fn(async (name: string) => info(name)),
      unload: vi.fn(async (name: string) => info(name, { status: { _tag: 'Unloaded' } })),
      setOverride: vi.fn(async (_name: string, _directory: string) => ({
        _tag: 'Applied' as const
      })),
      clearOverride: vi.fn(async (_name: string) => undefined),
      readRendererBundle: vi.fn(async (_name: string) => null)
    }
  }
  Object.assign(window, { dia: bridge })
  return {
    bridge,
    listenerCount: () => listeners.size,
    replaceList: (next: ReadonlyArray<PluginInfo>) => {
      current = next
    },
    emitStatusChanged: (name: string) => {
      for (const listener of listeners) listener({ name })
    },
    changeActivities: (next: ReadonlyArray<ActivityInfoJson>) => {
      currentActivities = next
      for (const listener of activityListeners) listener()
    }
  }
}

const rowOf = (name: string) => {
  const row = document.querySelector<HTMLElement>(`[data-plugin="${name}"]`)
  if (row === null) throw new Error(`no row for ${name}`)
  return within(row)
}

const linkOf = (name: string) => {
  const link = document.querySelector<HTMLElement>(
    `[data-plugin="${name}"] [data-slot="list-row-link"]`
  )
  if (link === null) throw new Error(`no row link for ${name}`)
  return link
}

const expand = async (name: string) => {
  await screen.findByText(name)
  fireEvent.click(linkOf(name))
}

const openMenu = async (name: string) => {
  await screen.findByText(name)
  fireEvent.click(rowOf(name).getByRole('button', { name: `More actions ${name}` }))
}

const chooseFromMenu = async (name: string, item: RegExp | string) => {
  await openMenu(name)
  fireEvent.click(await screen.findByRole('menuitem', { name: item }))
}

const rowOrder = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-plugin]')).map(
    (row) => row.dataset.plugin
  )

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('PluginSettings', () => {
  beforeEach(() => {
    installBridge([])
  })

  it('shows each plugin with its status and the folder it loads from', async () => {
    installBridge([
      info('chat', { root: '/work/chat', origin: 'override' }),
      info('theme', { status: { _tag: 'Unloaded' } })
    ])

    render(<PluginSettings />)
    await expand('chat')
    await expand('theme')

    expect(rowOf('chat').getByText('Loaded')).toBeTruthy()
    expect(rowOf('chat').getByText('/work/chat')).toBeTruthy()
    expect(rowOf('chat').getByText('Folder')).toBeTruthy()
    expect(rowOf('theme').getByText('Not loaded')).toBeTruthy()
    expect(rowOf('theme').getByText('Bundled')).toBeTruthy()
  })

  it('shows a loaded plugin as one line with its name and status, without its folder or memory', async () => {
    installBridge([info('chat', { root: '/work/chat', memoryBytes: 40_000_000 })])

    render(<PluginSettings />)

    await screen.findByText('chat')
    expect([
      rowOf('chat').queryByText('Loaded') !== null,
      rowOf('chat').queryByText('/work/chat'),
      rowOf('chat').queryByText(/^Memory/),
      linkOf('chat').getAttribute('aria-expanded')
    ]).toEqual([true, null, null, 'false'])
  })

  it('shows the folder and memory of a plugin when its row is expanded', async () => {
    installBridge([info('chat', { root: '/work/chat', memoryBytes: 40_000_000 })])
    render(<PluginSettings />)

    await expand('chat')

    expect([
      rowOf('chat').queryByText('/work/chat') !== null,
      rowOf('chat').queryByText('Memory 40.0 MB of 100.0 MB') !== null,
      linkOf('chat').getAttribute('aria-expanded')
    ]).toEqual([true, true, 'true'])
  })

  it('leaves Space on a row to its button, which the browser turns into a click', async () => {
    installBridge([info('chat')])
    render(<PluginSettings />)
    await screen.findByText('chat')

    const notCancelled = fireEvent.keyDown(linkOf('chat'), { key: ' ' })

    expect([linkOf('chat').tagName, notCancelled]).toEqual(['BUTTON', true])
  })

  it('lists a failed plugin first, expanded, with its error', async () => {
    installBridge([
      info('chat'),
      info('mcp'),
      info('org', { status: { _tag: 'Failed', message: 'Cannot find module ./store' } })
    ])

    render(<PluginSettings />)

    await screen.findByText('Cannot find module ./store')
    expect([rowOrder(), linkOf('org').getAttribute('aria-expanded')]).toEqual([
      ['org', 'chat', 'mcp'],
      'true'
    ])
  })

  it('keeps a failed plugin collapsed once the user collapses it', async () => {
    installBridge([info('org', { status: { _tag: 'Failed', message: 'Cannot find module' } })])
    render(<PluginSettings />)
    await screen.findByText('Cannot find module')

    fireEvent.click(linkOf('org'))

    expect([
      linkOf('org').getAttribute('aria-expanded'),
      rowOf('org').queryByText('Cannot find module')
    ]).toEqual(['false', null])
  })

  it('expands a plugin that fails while the page is open', async () => {
    const { replaceList, emitStatusChanged } = installBridge([info('org')])
    render(<PluginSettings />)
    await screen.findByText('org')

    replaceList([info('org', { status: { _tag: 'Failed', message: 'Cannot find module' } })])
    emitStatusChanged('org')

    await screen.findByText('Cannot find module')
    expect(linkOf('org').getAttribute('aria-expanded')).toBe('true')
  })

  it('shows the reason of the last failed reload under a plugin that kept running', async () => {
    installBridge([
      info('chat', { status: { _tag: 'Loaded', reloadError: 'Cannot import "host.ts"' } })
    ])

    render(<PluginSettings />)

    await screen.findByText('Cannot import "host.ts"')
    expect(rowOf('chat').getByText('Loaded, last reload failed')).toBeTruthy()
  })

  it('shows why a plugin needs a restart', async () => {
    installBridge([
      info('chat', {
        status: { _tag: 'RestartRequired', reason: 'memory', message: 'over the limit' }
      })
    ])

    render(<PluginSettings />)

    await screen.findByText('over the limit')
    expect(rowOf('chat').getByText('Restart dia to reload')).toBeTruthy()
  })

  it('shows memory use against the limit only for a plugin that has used some', async () => {
    installBridge([info('chat', { memoryBytes: 40_000_000 }), info('theme')])

    render(<PluginSettings />)
    await expand('chat')
    await expand('theme')

    await screen.findByText('Memory 40.0 MB of 100.0 MB')
    expect(rowOf('theme').queryByText(/^Memory/)).toBeNull()
  })

  it('reloads a plugin and shows the list the Host returns afterwards', async () => {
    const { bridge, replaceList } = installBridge([info('chat')])
    render(<PluginSettings />)
    await screen.findByText('chat')
    replaceList([info('chat', { memoryBytes: 12_000_000 })])
    fireEvent.click(linkOf('chat'))

    fireEvent.click(rowOf('chat').getByRole('button', { name: 'Reload chat' }))

    await screen.findByText('Memory 12.0 MB of 100.0 MB')
    expect(bridge.plugins.load).toHaveBeenCalledWith('chat')
  })

  it('offers Load instead of Reload and no Unload for a plugin that is not loaded', async () => {
    installBridge([info('theme', { status: { _tag: 'Unloaded' } })])

    render(<PluginSettings />)

    await openMenu('theme')

    expect(rowOf('theme').getByRole('button', { name: 'Load theme' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Unload' })).toBeNull()
  })

  it('unloads a plugin', async () => {
    const { bridge } = installBridge([info('chat')])
    render(<PluginSettings />)

    await chooseFromMenu('chat', 'Unload')

    await waitFor(() => expect(bridge.plugins.unload).toHaveBeenCalledWith('chat'))
  })

  it('points a plugin at the folder the user picks and reloads it', async () => {
    const { bridge } = installBridge([info('chat')])
    render(<PluginSettings />)

    await chooseFromMenu('chat', /Set folder/)

    await waitFor(() => expect(bridge.plugins.load).toHaveBeenCalledWith('chat'))
    expect(bridge.plugins.setOverride).toHaveBeenCalledWith('chat', '/work/chat')
  })

  it('changes nothing when the user cancels the folder picker', async () => {
    const { bridge } = installBridge([info('chat')])
    bridge.pickDirectory.mockResolvedValueOnce(null)
    render(<PluginSettings />)

    await chooseFromMenu('chat', /Set folder/)

    await waitFor(() => expect(bridge.pickDirectory).toHaveBeenCalled())
    expect(bridge.plugins.setOverride).not.toHaveBeenCalled()
    expect(bridge.plugins.load).not.toHaveBeenCalled()
  })

  it('shows why a folder was refused and does not reload the plugin', async () => {
    const { bridge } = installBridge([info('chat')])
    bridge.plugins.setOverride.mockResolvedValueOnce({
      _tag: 'Rejected',
      message: 'no plugin.json'
    } as never)
    render(<PluginSettings />)

    await chooseFromMenu('chat', /Set folder/)

    await screen.findByText('no plugin.json')
    expect(bridge.plugins.load).not.toHaveBeenCalled()
  })

  it('shows a failed bridge call on the plugin and lets the user retry it', async () => {
    const { bridge } = installBridge([info('chat')])
    bridge.plugins.load.mockRejectedValueOnce(new Error('bridge closed'))
    render(<PluginSettings />)
    await screen.findByText('chat')

    fireEvent.click(rowOf('chat').getByRole('button', { name: 'Reload chat' }))
    await screen.findByText('bridge closed')

    await waitFor(() =>
      expect(
        rowOf('chat').getByRole('button', { name: 'Reload chat' }).getAttribute('aria-disabled')
      ).toBeNull()
    )
  })

  it('offers to return only an overridden plugin to the bundled copy, and reloads it', async () => {
    const { bridge } = installBridge([
      info('chat', { origin: 'override', root: '/work/chat' }),
      info('theme')
    ])
    render(<PluginSettings />)
    await openMenu('theme')
    expect(screen.queryByRole('menuitem', { name: 'Use bundled' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    await chooseFromMenu('chat', 'Use bundled')

    await waitFor(() => expect(bridge.plugins.load).toHaveBeenCalledWith('chat'))
    expect(bridge.plugins.clearOverride).toHaveBeenCalledWith('chat')
  })

  it('ignores a second reload request while the first one is running', async () => {
    const { bridge } = installBridge([info('chat')])
    let finish: () => void = () => {}
    bridge.plugins.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(info('chat'))
        })
    )
    render(<PluginSettings />)
    await screen.findByText('chat')
    const reload = rowOf('chat').getByRole('button', { name: 'Reload chat' })

    fireEvent.click(reload)
    fireEvent.click(reload)
    finish()

    await waitFor(() => expect(bridge.plugins.list).toHaveBeenCalledTimes(2))
    expect(bridge.plugins.load).toHaveBeenCalledTimes(1)
  })

  it('keeps keyboard focus on Reload while the reload runs', async () => {
    const { bridge } = installBridge([info('chat')])
    let finish: () => void = () => {}
    bridge.plugins.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(info('chat'))
        })
    )
    render(<PluginSettings />)
    await screen.findByText('chat')
    const reload = rowOf('chat').getByRole('button', { name: 'Reload chat' })
    reload.focus()

    fireEvent.click(reload)

    await waitFor(() => expect(reload.getAttribute('aria-disabled')).toBe('true'))
    expect(document.activeElement).toBe(reload)
    finish()
  })

  it('says so when there are no plugins', async () => {
    render(<PluginSettings />)

    await screen.findByText('No plugins found.')
  })

  it('shows placeholder rows until the first list arrives, then the real rows', async () => {
    const { bridge } = installBridge([])
    let deliver: (plugins: ReadonlyArray<PluginInfo>) => void = () => {}
    bridge.plugins.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve
        })
    )

    render(<PluginSettings />)

    expect(screen.getByLabelText('Loading plugins')).toBeTruthy()
    expect(screen.queryByText('No plugins found.')).toBeNull()
    deliver([info('chat')])
    await screen.findByText('chat')
    expect(screen.queryByLabelText('Loading plugins')).toBeNull()
  })

  it('lets the user reload, unload and set a folder for a loaded adapter', async () => {
    installBridge([info('claude-code', { category: 'adapter' })])

    render(<PluginSettings />)

    await openMenu('claude-code')
    const reload = rowOf('claude-code').getByRole('button', { name: 'Reload claude-code' })
    const itemDisabled = (name: RegExp | string) =>
      screen.getByRole('menuitem', { name }).getAttribute('aria-disabled') === 'true'

    expect([
      reload.getAttribute('aria-disabled') === 'true',
      itemDisabled('Unload'),
      itemDisabled(/Set folder/)
    ]).toEqual([false, false, false])
  })

  it('shows a plugin the Host is still loading as Loading with its actions disabled', async () => {
    installBridge([info('chat', { status: { _tag: 'Loading' } })])

    render(<PluginSettings />)

    await openMenu('chat')

    expect(rowOf('chat').getByText('Loading…')).toBeTruthy()
    expect(
      rowOf('chat').getByRole('button', { name: 'Load chat' }).getAttribute('aria-disabled')
    ).toBe('true')
    expect(screen.queryByRole('menuitem', { name: 'Unload' })).toBeNull()
  })

  it('updates a row when the Host reports that the plugin changed state', async () => {
    const { replaceList, emitStatusChanged } = installBridge([
      info('chat', { status: { _tag: 'Loading' } })
    ])
    render(<PluginSettings />)
    await screen.findByText('Loading…')

    replaceList([info('chat', { status: { _tag: 'Loaded' } })])
    emitStatusChanged('chat')

    await waitFor(() => expect(rowOf('chat').getByText('Loaded')).toBeTruthy())
    expect(rowOf('chat').queryByText('Loading…')).toBeNull()
  })

  it('keeps the newest list when an older list response arrives last', async () => {
    const { bridge, emitStatusChanged } = installBridge([])
    const deliveries: Array<(plugins: ReadonlyArray<PluginInfo>) => void> = []
    const pendingList = () =>
      new Promise<ReadonlyArray<PluginInfo>>((resolve) => {
        deliveries.push(resolve)
      })
    bridge.plugins.list.mockImplementationOnce(pendingList).mockImplementationOnce(pendingList)
    render(<PluginSettings />)
    emitStatusChanged('chat')
    await waitFor(() => expect(deliveries).toHaveLength(2))

    deliveries[1]?.([info('chat', { status: { _tag: 'Loaded' } })])
    await screen.findByText('Loaded')
    deliveries[0]?.([info('chat', { status: { _tag: 'Loading' } })])

    await waitFor(() => expect(bridge.plugins.list).toHaveBeenCalledTimes(2))
    expect(rowOf('chat').getByText('Loaded')).toBeTruthy()
    expect(rowOf('chat').queryByText('Loading…')).toBeNull()
  })

  it('stops listening for status changes when the page closes', async () => {
    const { listenerCount } = installBridge([info('chat')])
    const { unmount } = render(<PluginSettings />)
    await screen.findByText('chat')
    expect(listenerCount()).toBe(1)

    unmount()

    await waitFor(() => expect(listenerCount()).toBe(0))
  })

  it('shows a failed background activity under its plugin with the reason', async () => {
    installBridge(
      [info('claude-code')],
      [
        modelList({
          _tag: 'Scheduled',
          nextRunAt: DUE_AT,
          lastRun: { _tag: 'RunFailed', at: '2026-10-25T15:00:00.000Z', message: 'spawn ENOENT' }
        })
      ]
    )

    render(<PluginSettings />)
    await expand('claude-code')

    await screen.findByText('Model list')
    expect(rowOf('claude-code').getByText(/^Failed .+, retries .+$/)).toBeTruthy()
    expect(rowOf('claude-code').getByText('spawn ENOENT')).toBeTruthy()
  })

  it('runs a background activity of its plugin from Run now', async () => {
    const { bridge } = installBridge(
      [info('claude-code')],
      [modelList({ _tag: 'Scheduled', nextRunAt: DUE_AT })]
    )
    render(<PluginSettings />)
    await expand('claude-code')

    fireEvent.click(await screen.findByRole('button', { name: 'Run Model list for claude-code' }))

    expect(bridge.activities.run).toHaveBeenCalledWith('claude-code', 'models')
  })

  it('ignores Run now while the activity is running', async () => {
    const { bridge } = installBridge([info('claude-code')], [modelList({ _tag: 'Running' })])
    render(<PluginSettings />)
    await expand('claude-code')

    fireEvent.click(await screen.findByRole('button', { name: 'Run Model list for claude-code' }))

    expect(bridge.activities.run).not.toHaveBeenCalled()
  })

  it('announces that an activity failed once its run ends', async () => {
    const { changeActivities } = installBridge(
      [info('claude-code')],
      [modelList({ _tag: 'Scheduled', nextRunAt: DUE_AT })]
    )
    render(<PluginSettings />)
    await expand('claude-code')
    await screen.findByText('Model list')

    changeActivities([modelList({ _tag: 'Running' })])
    await screen.findByText('Running…')
    changeActivities([
      modelList({
        _tag: 'Scheduled',
        nextRunAt: DUE_AT,
        lastRun: { _tag: 'RunFailed', at: '2026-10-25T15:00:00.000Z', message: 'spawn ENOENT' }
      })
    ])

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Model list failed'))
  })
})

describe('PluginPageActionsSlot', () => {
  it('shows each action as a button that runs it when clicked', async () => {
    installBridge([])
    const createPlugin = vi.fn()
    await act(() =>
      startRendererRegistry({
        'dia-settings': settings,
        'dia-creator': (ctx) =>
          addEntry(ctx, PluginPageActionsSlot, {
            id: 'create-plugin',
            order: 10,
            label: 'Create a plugin…',
            icon: HammerIcon,
            run: createPlugin
          })
      })
    )

    render(<PluginSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Create a plugin…' }))

    expect(createPlugin).toHaveBeenCalledOnce()
  })
})

describe('what a plugin changes in the UI', () => {
  const RowSlot = SingleSlot.make('threads.row')

  afterEach(() => setShippedPlugins([]))

  const linesOf = (name: string) =>
    rowOf(name)
      .queryAllByRole('listitem')
      .map((line) => line.textContent)

  it('lists every fill, wrap and change of a plugin dia does not ship', async () => {
    setShippedPlugins(['dia-threads'])
    installBridge([info('dia-threads'), info('mine', { origin: 'override' })])
    await act(() =>
      startRendererRegistry({
        'dia-threads': (ctx) => fillSlot(ctx, SidebarSlot, () => null),
        mine: (ctx) =>
          Effect.gen(function* () {
            yield* fillSlot(ctx, SidebarSlot, () => null)
            yield* wrapSlot(ctx, RowSlot, () => null)
            yield* changeEntry(
              ctx,
              PluginPageActionsSlot,
              { plugin: 'dia-creator', id: 'create-plugin' },
              () => undefined
            )
          })
      })
    )

    render(<PluginSettings />)
    await expand('mine')

    expect(linesOf('mine')).toEqual([
      'Replaces layout.sidebar from dia-threads',
      'Wraps threads.row',
      'Changes settings.pluginActions › dia-creator/create-plugin'
    ])
  })

  it('says which plugin is drawn instead of a hidden fill', async () => {
    installBridge([info('mine', { origin: 'override' })])
    await act(() =>
      startRendererRegistry({
        mine: (ctx) => fillSlot(ctx, SidebarSlot, () => null),
        other: (ctx) => fillSlot(ctx, SidebarSlot, () => null, { priority: 1 })
      })
    )

    render(<PluginSettings />)
    await expand('mine')

    expect(linesOf('mine')).toEqual(['Not drawn in layout.sidebar, other is drawn instead'])
  })

  it('says why a wrapper failed to draw', async () => {
    installBridge([info('mine', { origin: 'override' })])
    await act(() =>
      startRendererRegistry({
        mine: (ctx) =>
          wrapSlot(ctx, RowSlot, () => {
            throw new Error('badge broke')
          })
      })
    )

    render(
      <>
        <Slot of={RowSlot}>row</Slot>
        <PluginSettings />
      </>
    )
    await expand('mine')

    expect(linesOf('mine')).toEqual(['Failed to draw threads.row: badge broke'])
  })

  it('lists nothing for a shipped plugin that only fills a slot of its own', async () => {
    setShippedPlugins(['dia-threads'])
    installBridge([info('dia-threads')])
    await act(() =>
      startRendererRegistry({
        'dia-threads': (ctx) => fillSlot(ctx, SidebarSlot, () => null)
      })
    )

    render(<PluginSettings />)
    await expand('dia-threads')

    expect(linesOf('dia-threads')).toEqual([])
  })
})
