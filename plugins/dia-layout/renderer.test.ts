// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, atomRegistry } from '@dia/renderer-plugin'
import { PagesSlot } from '@dia-plugin/dia-layout/slots'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry, type PluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, Option, Scope } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkspaceUi, workspaceUiPlugin } from '../dia-workspace/ui.fake'
import layout from './renderer'

const PANE_A = '00000000-0000-4000-8000-00000000000a'
const GREETING = { plugin: 'example', id: 'greeting' }

const manifest = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  renderer: 'renderer.ts',
  load: 'eager'
})

const addsPage =
  (id: string): PluginSetup<PluginServices> =>
  (ctx) =>
    addEntry(ctx, PagesSlot, {
      id,
      order: 10,
      label: id,
      icon: () => null,
      component: () => null
    })

const startRegistry = (setups: Record<string, PluginSetup<PluginServices>>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const registry: PluginRegistry = yield* makePluginRegistry<PluginServices>({
        catalog: {
          names: () => Effect.succeed(Object.keys(setups)),
          resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
        },
        loader: {
          peek: (name) => Effect.succeed(manifest(name)),
          load: (name, _root, use) =>
            use({
              manifest: manifest(name),
              resolveSetup: Effect.succeed(Option.fromNullishOr(setups[name])),
              importers: []
            })
        },
        extend: (services) => Effect.succeed(services)
      }).pipe(Scope.provide(scope))
      yield* registry.start()
      return registry
    })
  )

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  }
}

const openGreetingOverPaneA = async (setups: Record<string, PluginSetup<PluginServices>>) => {
  const callWhenServed = vi.fn(async (..._call: ReadonlyArray<unknown>) => ({
    _tag: 'Success',
    value: null
  }))
  vi.stubGlobal('window', { dia: { plugins: { callWhenServed } } })
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  const { atoms, ui } = createWorkspaceUi()
  const registry = await startRegistry({ 'dia-workspace': workspaceUiPlugin(ui), ...setups })
  atomRegistry.set(atoms.openPage, Option.some({ key: GREETING, shownBefore: PANE_A }))
  ui.actions.openPage(GREETING)
  return {
    registry,
    openPage: () => atomRegistry.get(atoms.openPage),
    lastSelected: () => callWhenServed.mock.calls.at(-1)?.slice(1, 3)
  }
}

afterEach(() => {
  atomRegistry.reset()
  vi.unstubAllGlobals()
})

describe('the layout plugin', () => {
  it('closes the open page when the plugin that added it unloads, and shows the tab it hid', async () => {
    const { registry, openPage, lastSelected } = await openGreetingOverPaneA({
      layout,
      example: addsPage('greeting')
    })

    await Effect.runPromise(registry.unload('example'))

    expect(openPage()).toEqual(Option.none())
    await vi.waitFor(() => expect(lastSelected()).toEqual(['SelectTab', { paneId: PANE_A }]))
  })

  it('leaves the open page open when another plugin removes its page', async () => {
    const { registry, openPage } = await openGreetingOverPaneA({
      layout,
      example: addsPage('greeting'),
      org: addsPage('roster')
    })

    await Effect.runPromise(registry.unload('org'))

    expect(Option.map(openPage(), (open) => open.key)).toEqual(Option.some(GREETING))
  })
})
