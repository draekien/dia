import type { SettingsLocation, SettingsUi } from '@dia-plugin/dia-settings/ui'
import { Effect } from 'effect'

/** The window event the Settings dialog listens for; its `detail` is the requested location. */
export const OPEN_SETTINGS_EVENT = 'dia:open-settings'

/** The window event the Settings dialog listens for to close itself. */
export const CLOSE_SETTINGS_EVENT = 'dia:close-settings'

/**
 * The service this copy of `dia-settings` provides under `SettingsUiKey`. It reaches the Settings
 * dialog while that dialog is mounted. Use it inside `dia-settings`; other plugins read the key.
 */
export const settingsUi: SettingsUi = {
  open: (location?: SettingsLocation) => {
    Effect.runSync(Effect.logDebug('Opening Settings', { location }))
    window.dispatchEvent(
      new CustomEvent<SettingsLocation | undefined>(OPEN_SETTINGS_EVENT, { detail: location })
    )
  },
  close: () => {
    Effect.runSync(Effect.logDebug('Closing Settings'))
    window.dispatchEvent(new CustomEvent(CLOSE_SETTINGS_EVENT))
  }
}
