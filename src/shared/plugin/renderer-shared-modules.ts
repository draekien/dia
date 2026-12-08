import { Schema } from 'effect'

/**
 * A bare specifier the renderer entry of a plugin loaded from a folder may import; dia supplies
 * the module, so every plugin runs on the copy the rest of the window uses. A folder plugin's
 * renderer entry may also import relative files inside its folder and `@dia-plugin/<shipped
 * plugin>/<file>` exports. Adding a literal changes the plugin API.
 */
export const RendererSharedModule = Schema.Literals([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'effect',
  'effect/reactivity',
  '@effect/atom-react',
  '@tanstack/react-hotkeys',
  'lucide-react',
  '@dia/renderer-plugin'
])
export type RendererSharedModule = typeof RendererSharedModule.Type

/** Whether `specifier` is a {@link RendererSharedModule}. */
export const isRendererSharedModule = Schema.is(RendererSharedModule)
