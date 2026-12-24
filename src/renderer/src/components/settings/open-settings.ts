import { Effect } from 'effect'

/** The window event the Settings dialog listens for; its `detail` is the requested {@link SettingsLocation}. */
export const OPEN_SETTINGS_EVENT = 'dia:open-settings'

/** The window event the Settings dialog listens for to close itself. */
export const CLOSE_SETTINGS_EVENT = 'dia:close-settings'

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

/** The Claude Code panel of the Adapters page. */
export const CLAUDE_CODE_SETTINGS: SettingsLocation = {
  plugin: 'dia-agent-adapters',
  id: 'adapters',
  section: 'dia-claude-code'
}

/**
 * Opens the Settings dialog on `location`, or on the page last viewed when omitted. Call it from
 * anywhere in the renderer; the Settings dialog responds while the `settings` plugin is loaded.
 */
export function openSettings(location?: SettingsLocation): void {
  Effect.runSync(Effect.logDebug('Opening Settings', { location }))
  window.dispatchEvent(
    new CustomEvent<SettingsLocation | undefined>(OPEN_SETTINGS_EVENT, { detail: location })
  )
}

/**
 * Closes the Settings dialog if it is open. Call it before navigating away from a Settings page,
 * such as to show a thread; it does nothing when no Settings dialog is mounted.
 */
export function closeSettings(): void {
  Effect.runSync(Effect.logDebug('Closing Settings'))
  window.dispatchEvent(new CustomEvent(CLOSE_SETTINGS_EVENT))
}
