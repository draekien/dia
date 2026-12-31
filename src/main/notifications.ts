import type { PluginNotification } from '@shared/domain/notification'
import { type BrowserWindow, Notification } from 'electron'

/** Whether the user can see `window`: it is shown, not minimised and focused. */
export const isWindowAttended = (window: BrowserWindow): boolean =>
  window.isVisible() && !window.isMinimized() && window.isFocused()

/**
 * Calls `report` with {@link isWindowAttended} when it changes on `window` being focused, blurred,
 * shown, hidden, minimised or restored. Call once per window.
 */
export const watchWindowAttention = (
  window: BrowserWindow,
  report: (attended: boolean) => void
): void => {
  let reported: boolean | undefined
  const onChange = (): void => {
    const attended = isWindowAttended(window)
    if (attended === reported) return
    reported = attended
    report(attended)
  }
  window.on('focus', onChange)
  window.on('blur', onChange)
  window.on('show', onChange)
  window.on('hide', onChange)
  window.on('minimize', onChange)
  window.on('restore', onChange)
}

/**
 * Returns a function that shows `plugin`'s {@link PluginNotification} as an OS notification.
 * Clicking it restores, shows and focuses `window`, then calls `onClick` with that plugin and the
 * notification's `id`. A newer notification with the same plugin and `id` closes the older one.
 */
export const makeNotifier = (
  window: BrowserWindow,
  onClick: (plugin: string, id: string) => void
): ((plugin: string, notification: PluginNotification) => void) => {
  const shown = new Map<string, Notification>()
  return (plugin, { id, title, body }) => {
    const key = JSON.stringify([plugin, id])
    shown.get(key)?.close()
    const toast = new Notification({ title, body })
    toast.on('click', () => {
      if (shown.get(key) === toast) shown.delete(key)
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      onClick(plugin, id)
    })
    shown.set(key, toast)
    toast.show()
  }
}
