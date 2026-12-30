import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Effect, Ref, Scope } from 'effect'
import { setShippedPlugins } from '../lib/slot-contributions'
import {
  type FolderBundles,
  followHostPlugins,
  makeRendererPlugins,
  type RendererPluginSources
} from './renderer-plugins'

const nameOf = (path: string): string => path.split('/').at(-2) ?? path

const byPluginName = <A>(modules: Record<string, A>): Record<string, A> =>
  Object.fromEntries(Object.entries(modules).map(([path, value]) => [nameOf(path), value]))

const builtIn: RendererPluginSources = {
  manifests: byPluginName(
    import.meta.glob<unknown>('../../../../plugins/*/plugin.json', {
      eager: true,
      import: 'default'
    })
  ),
  entries: byPluginName(import.meta.glob('../../../../plugins/*/renderer.ts'))
}

/**
 * Starts the renderer's plugin registry over the plugins bundled with dia. It resolves once the
 * plugins whose manifest says `load: "eager"` have settled; the others keep loading in the
 * background. Call it once when the renderer starts; the returned registry lives for the lifetime
 * of the page, and its `load`, `unload` and `list` operate on the bundled plugins' renderer
 * entries. Each renderer entry then loads and unloads when the Host loads and unloads its plugin,
 * and the renderer entry of a plugin the Host loads from a folder runs the bundle the Host built.
 */
export const startRendererPlugins = (): Promise<PluginRegistry> =>
  Effect.runPromise(
    Effect.gen(function* () {
      setShippedPlugins(Object.keys(builtIn.manifests))
      const scope = yield* Scope.make()
      const folders: FolderBundles = yield* Ref.make<ReadonlyMap<string, RendererBundle>>(new Map())
      const registry = yield* makeRendererPlugins(builtIn, folders).pipe(Scope.provide(scope))
      yield* registry.start()
      yield* followHostPlugins(registry, window.dia.plugins, folders).pipe(Scope.provide(scope))
      return registry
    })
  )
