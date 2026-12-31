import { type PluginInfo, type PluginStatus, ServiceKey } from '@dia/plugin'
import { Predicate } from 'effect'
import type { Atom } from 'effect/reactivity'

/** The plugin list `dia-settings` provides to other renderer plugins. */
export interface PluginList {
  /**
   * Every known plugin, or `undefined` until the first list arrives. It is read again whenever the
   * Host reports that a plugin changed state.
   */
  readonly plugins: Atom.Atom<ReadonlyArray<PluginInfo> | undefined>
}

const isPluginList = (value: unknown): value is PluginList =>
  Predicate.isObject(value) && Predicate.hasProperty(value, 'plugins')

/**
 * The service key `dia-settings` provides; read the list with
 * `useServiceAtom(PluginListKey, (list) => list.plugins, undefined)`. It is absent while
 * `dia-settings` is not loaded.
 */
export const PluginListKey = ServiceKey.make('pluginList', isPluginList)

/** The short label for a plugin's load state, such as "Loaded" or "Failed to load". */
export const pluginStatusLabel = (status: PluginStatus): string => {
  switch (status._tag) {
    case 'Unloaded':
      return 'Not loaded'
    case 'Loading':
      return 'Loading…'
    case 'Loaded':
      return status.reloadError === undefined ? 'Loaded' : 'Loaded, last reload failed'
    case 'Failed':
      return 'Failed to load'
    case 'Waiting':
      return `Waiting for ${status.missing.join(', ')}`
    case 'RestartRequired':
      return 'Restart dia to reload'
  }
}
