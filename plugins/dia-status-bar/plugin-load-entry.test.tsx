// @vitest-environment jsdom

import { TooltipProvider } from '@dia/renderer-plugin'
import { PluginListKey, type SettingsLocation, SettingsUiKey } from '@dia-plugin/dia-settings/ui'
import {
  PluginFailed,
  type PluginInfo,
  PluginLoaded,
  type PluginStatus
} from '@shared/plugin/manifest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { PluginLoadEntry } from './plugin-load-entry'

const plugin = (name: string, status: PluginStatus): PluginInfo => ({
  name,
  category: 'feature',
  origin: 'default',
  root: `/plugins/${name}`,
  status,
  memoryBytes: 0,
  provides: []
})

const failed = (name: string) => plugin(name, PluginFailed.make({ message: 'boom' }))
const loaded = (name: string) => plugin(name, PluginLoaded.make({}))

const opened = vi.fn<(location?: SettingsLocation) => void>()

const showWith = async (
  plugins: ReadonlyArray<PluginInfo>,
  { settingsUi = true }: { readonly settingsUi?: boolean } = {}
) => {
  await startRendererRegistry({
    'dia-settings': (ctx) =>
      Effect.gen(function* () {
        yield* ctx.provide(PluginListKey, { plugins: Atom.make(plugins) })
        if (settingsUi) yield* ctx.provide(SettingsUiKey, { open: opened, close: () => {} })
      })
  })
  return render(
    <TooltipProvider>
      <PluginLoadEntry />
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  opened.mockClear()
})

describe('PluginLoadEntry', () => {
  it('renders nothing while every plugin has loaded', async () => {
    const { container } = await showWith([loaded('dia-git'), loaded('dia-cost')])

    expect(container.textContent).toBe('')
  })

  it('reports one failed plugin in the singular', async () => {
    await showWith([loaded('dia-git'), failed('dia-cost')])

    expect(screen.getByRole('button', { name: '1 plugin failed to load' })).toBeTruthy()
  })

  it('counts every failed plugin in the plural', async () => {
    await showWith([failed('dia-git'), loaded('dia-tools'), failed('dia-cost')])

    expect(screen.getByRole('button', { name: '2 plugins failed to load' })).toBeTruthy()
  })

  it('does not count a loaded plugin whose last reload failed', async () => {
    const { container } = await showWith([
      plugin('dia-git', PluginLoaded.make({ reloadError: 'boom' }))
    ])

    expect(container.textContent).toBe('')
  })

  it('names the failed plugins in its tooltip', async () => {
    await showWith([failed('dia-git'), loaded('dia-tools'), failed('dia-cost')])

    fireEvent.focus(screen.getByRole('button'))

    expect(await screen.findByText('dia-git, dia-cost')).toBeTruthy()
  })

  it('opens Settings at the plugins page when clicked', async () => {
    await showWith([failed('dia-cost')])

    fireEvent.click(screen.getByRole('button', { name: '1 plugin failed to load' }))

    expect(opened.mock.calls).toEqual([[{ plugin: 'dia-settings', id: 'plugins' }]])
  })

  it('does nothing when clicked while no plugin can open Settings', async () => {
    const events: Array<Event> = []
    const listener = (event: Event) => events.push(event)
    window.addEventListener('dia:open-settings', listener)
    await showWith([failed('dia-cost')], { settingsUi: false })

    fireEvent.click(screen.getByRole('button', { name: '1 plugin failed to load' }))

    window.removeEventListener('dia:open-settings', listener)
    expect(events).toEqual([])
  })

  it('renders nothing while dia-settings is not loaded', async () => {
    await startRendererRegistry({})

    const { container } = render(<PluginLoadEntry />)

    expect(container.textContent).toBe('')
  })
})
