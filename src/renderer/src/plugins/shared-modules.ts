import exportLoaders from 'virtual:dia-plugin-exports'
import { errorMessage, PluginLoadError } from '@shared/plugin/plugin-registry'
import type { RendererSharedModule } from '@shared/plugin/renderer-shared-modules'
import { Effect, Option } from 'effect'

const sharedModuleLoaders: Readonly<Record<RendererSharedModule, () => Promise<unknown>>> = {
  react: () => import('react'),
  'react/jsx-runtime': () => import('react/jsx-runtime'),
  'react-dom': () => import('react-dom'),
  'react-dom/client': () => import('react-dom/client'),
  effect: () => import('effect'),
  'effect/reactivity': () => import('effect/reactivity'),
  '@effect/atom-react': () => import('@effect/atom-react'),
  '@tanstack/react-hotkeys': () => import('@tanstack/react-hotkeys'),
  'lucide-react': () => import('lucide-react'),
  '@dia/renderer-plugin': () => import('@dia/renderer-plugin')
}

const loaderFor = (specifier: string): (() => Promise<unknown>) | undefined =>
  Object.hasOwn(sharedModuleLoaders, specifier)
    ? sharedModuleLoaders[specifier as RendererSharedModule]
    : exportLoaders[specifier]

/**
 * Loads the module the renderer entry of a plugin loaded from a folder gets for `specifier`: one
 * of the `RendererSharedModule` packages, or an `@dia-plugin/<shipped plugin>/<file>` export.
 * Succeeds with the module instance the rest of the window imports, or none for a specifier dia
 * does not share; fails with a {@link PluginLoadError} when the module does not load.
 */
export const loadSharedModule = (
  specifier: string
): Effect.Effect<Option.Option<unknown>, PluginLoadError> => {
  const load = loaderFor(specifier)
  if (load === undefined) return Effect.succeed(Option.none())
  return Effect.tryPromise({
    try: load,
    catch: (cause) =>
      new PluginLoadError({ message: `Cannot load "${specifier}": ${errorMessage(cause)}` })
  }).pipe(Effect.map(Option.some))
}
