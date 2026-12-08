import { Schema } from 'effect'
import { PluginManifest } from './manifest'

/**
 * The renderer entry of a plugin loaded from a folder, compiled by the Host, with the manifest the
 * Host loaded it from. Run `code` with the renderer's `evaluateBundle`; it is opaque to every other
 * reader. `imports` lists the specifiers `code` passes to `require`, each a module dia shares with
 * plugins. `revision` increases each time a load of the plugin succeeds. `css` holds the CSS the
 * entry's files import, absent when they import none.
 */
export const RendererBundle = Schema.Struct({
  revision: Schema.Int,
  manifest: PluginManifest,
  code: Schema.String,
  imports: Schema.Array(Schema.String),
  css: Schema.optional(Schema.String)
})
export type RendererBundle = typeof RendererBundle.Type
