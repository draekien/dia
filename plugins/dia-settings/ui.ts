import {
  type PluginInfo,
  type PluginServices,
  type PluginStatus,
  ServiceKey,
  type WhenProvidedRefusedError
} from '@dia/plugin'
import { Effect, Predicate, type Scope } from 'effect'
import type { Atom } from 'effect/reactivity'

/**
 * A Settings page: `plugin` and `id` are the key of the page's `SettingsPagesSlot` entry (the
 * adding plugin's name and the entry's `id`). `section` names a part of that page, which the page
 * interprets; the Adapters page reads it as `<adapter>` or `<adapter>/<tab>`, where `<adapter>` is
 * an adapter plugin's name and `<tab>` is the id of one of its tabs.
 */
export type SettingsLocation = {
  readonly plugin: string
  readonly id: string
  readonly section?: string
}

/** Opens and closes the Settings dialog, as `dia-settings` provides it to other renderer plugins. */
export interface SettingsUi {
  /** Opens the dialog on `location`, or on the page last viewed when omitted. */
  readonly open: (location?: SettingsLocation) => void
  /**
   * Closes the dialog if it is open. Call it before navigating away from a Settings page, such as
   * to show a thread.
   */
  readonly close: () => void
}

const isSettingsUi = (value: unknown): value is SettingsUi =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, 'open') &&
  Predicate.hasProperty(value, 'close')

/**
 * The service key `dia-settings` provides {@link SettingsUi} under. In a component, read it with
 * `useProvided(SettingsUiKey)` and pass the result to {@link settingsUiOrAbsent}; outside one,
 * use {@link followSettingsUi}. It is absent while `dia-settings` is not loaded.
 */
export const SettingsUiKey = ServiceKey.make<'settingsUi', SettingsUi>('settingsUi', isSettingsUi)

const ignored = (message: string, annotations: Record<string, unknown>): void =>
  Effect.runSync(Effect.logDebug(message, annotations))

const ABSENT: SettingsUi = {
  open: (location) => ignored('Settings cannot open while it is not provided', { location }),
  close: () => ignored('Settings cannot close while it is not provided', {})
}

/**
 * `service`, or while it is `undefined` a {@link SettingsUi} whose operations only log at debug
 * level. Call it on the value of `useProvided(SettingsUiKey)`.
 */
export const settingsUiOrAbsent = (service: SettingsUi | undefined): SettingsUi => service ?? ABSENT

/**
 * A {@link SettingsUi} for code outside a component. Each call reaches the service provided at
 * that moment, as {@link settingsUiOrAbsent} does. Run it in a plugin's setup, or inside a
 * `whenProvided` setup.
 */
export const followSettingsUi = (
  ctx: Pick<PluginServices, 'whenProvided'>
): Effect.Effect<SettingsUi, WhenProvidedRefusedError, Scope.Scope> =>
  Effect.gen(function* () {
    let provided: SettingsUi | undefined
    yield* ctx.whenProvided([SettingsUiKey], (services) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          provided = services.settingsUi
        }),
        () =>
          Effect.sync(() => {
            provided = undefined
          })
      )
    )
    return {
      open: (location) => settingsUiOrAbsent(provided).open(location),
      close: () => settingsUiOrAbsent(provided).close()
    }
  })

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
