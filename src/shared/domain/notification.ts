import { Schema } from 'effect'

/**
 * An OS notification a plugin shows. `title` and `body` are the text the OS shows. `id` is the
 * plugin's own name for the notification: a newer one with the same `id` replaces it, and a click
 * reports it. Pass one to `ctx.window.notify`.
 */
export const PluginNotification = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  body: Schema.String
})
export type PluginNotification = typeof PluginNotification.Type
