import type { PluginServices, PluginSetup } from '@dia/plugin'
import type { AdapterSummary } from '@dia-plugin/dia-agent-adapters/calls'
import { type AgentAdaptersUi, AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import type { ModelCatalogState, ModelPreferences } from './models'
import { PermissionModeItems } from './permission-mode-items'

/**
 * Provides `ui` under `AgentAdaptersUiKey` in a fresh renderer registry, for a component test.
 * `others` are loaded into the same registry, keyed by plugin name.
 */
export const provideAgentAdaptersUi = (
  ui: AgentAdaptersUi,
  others: Record<string, PluginSetup<PluginServices>> = {}
) =>
  startRendererRegistry({
    ...others,
    'dia-agent-adapters': (ctx) => ctx.provide(AgentAdaptersUiKey, ui)
  })

/**
 * An `AgentAdaptersUi` over fixed adapters and model lists. `preferences` is read when an atom is
 * first used. Every other atom holds its loading value.
 */
export const fakeAgentAdaptersUi = (state: {
  readonly adapters: ReadonlyArray<AdapterSummary>
  readonly catalogs: Readonly<Record<string, ModelCatalogState>>
  readonly preferences: () => ModelPreferences.ModelPreferences
}): AgentAdaptersUi => {
  const noStatus = Atom.make(undefined)
  const noModes = Atom.make([])
  return {
    adapters: Atom.make(state.adapters),
    status: () => noStatus,
    models: Atom.family((adapter: string) => Atom.make(state.catalogs[adapter])),
    preferences: Atom.family((adapter: string) =>
      Atom.make(() => {
        const { defaults, adapters } = state.preferences()
        const own = adapters[adapter]
        return { defaults, adapters: own === undefined ? {} : { [adapter]: own } }
      })
    ),
    disabledPermissionModes: () => noModes,
    setPreferences: () => Effect.void,
    PermissionModeItems
  }
}
