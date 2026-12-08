import type { PluginApi } from '@shared/ipc/contract'
import type { PluginServices } from '@shared/plugin/api'
import { importSetup } from '@shared/plugin/entry'
import { type PluginInfo, PluginManifest } from '@shared/plugin/manifest'
import {
  type LoadedPlugin,
  makePluginRegistry,
  PluginLoadError,
  type PluginRegistry
} from '@shared/plugin/plugin-registry'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Data, Effect, Option, Queue, Ref, Result, Schema, type Scope, Stream } from 'effect'
import { setupOfBundle } from './folder-entries'

/**
 * The renderer plugins available to the app, keyed by plugin name. `manifests` holds each
 * plugin's decoded-or-raw `plugin.json` contents; `entries` holds, for plugins with a `renderer`
 * entry, a function that imports that entry module.
 */
export interface RendererPluginSources {
  readonly manifests: Readonly<Record<string, unknown>>
  readonly entries: Readonly<Record<string, () => Promise<unknown>>>
}

/**
 * The renderer bundles of the plugins dia does not ship that the Host has loaded from a folder,
 * keyed by plugin name. Make one with `Ref.make(new Map())` and pass the same `Ref` to
 * {@link makeRendererPlugins} and {@link followHostPlugins}: the follower writes it, the registry
 * reads it.
 */
export type FolderBundles = Ref.Ref<ReadonlyMap<string, RendererBundle>>

const decodeManifest = Schema.decodeUnknownResult(PluginManifest, { errors: 'all' })

/**
 * Builds the renderer's plugin registry over `sources` and `folders`, with the same lifecycle as
 * the Host's: `load` opens or replaces a plugin's `renderer` entry in its own scope, `unload`
 * closes it, dependants of a changed service wait and reopen. Every plugin scope closes with the
 * scope the returned effect runs in. A plugin with no `renderer` entry loads as a plugin with
 * nothing to run. A plugin in `folders` loads from its bundle; its catalog origin is `override`.
 * The renderer registry has no memory limit.
 */
export const makeRendererPlugins = (
  sources: RendererPluginSources,
  folders: FolderBundles
): Effect.Effect<PluginRegistry, never, Scope.Scope> => {
  const readBundled = Effect.fn('RendererPluginLoader.readBundled')(function* (name: string) {
    const decoded = decodeManifest(sources.manifests[name])
    if (Result.isFailure(decoded)) {
      return yield* new PluginLoadError({
        message: `Invalid manifest for "${name}": ${String(decoded.failure)}`
      })
    }
    const manifest = decoded.success
    if (manifest.renderer === undefined) {
      return { manifest, resolveSetup: Effect.succeed(Option.none()) }
    }

    const importEntry = sources.entries[name]
    if (importEntry === undefined) {
      return yield* new PluginLoadError({
        message: `Plugin "${name}" declares a renderer entry but none was bundled`
      })
    }
    return {
      manifest,
      resolveSetup: importSetup<PluginServices>(manifest.renderer, importEntry).pipe(
        Effect.map(Option.some)
      )
    }
  })

  const readFolder = (bundle: RendererBundle) => ({
    manifest: bundle.manifest,
    resolveSetup:
      bundle.manifest.renderer === undefined
        ? Effect.succeed(Option.none())
        : setupOfBundle<PluginServices>(bundle).pipe(Effect.map(Option.some))
  })

  const read = Effect.fn('RendererPluginLoader.read')(function* (name: string) {
    const bundle = (yield* Ref.get(folders)).get(name)
    return bundle === undefined ? yield* readBundled(name) : readFolder(bundle)
  })

  return makePluginRegistry<PluginServices>({
    catalog: {
      names: () =>
        Ref.get(folders).pipe(
          Effect.map((bundles) => [...Object.keys(sources.manifests), ...bundles.keys()])
        ),
      resolve: (name) =>
        Ref.get(folders).pipe(
          Effect.map((bundles) => {
            if (bundles.has(name)) return Option.some({ root: name, origin: 'override' as const })
            return name in sources.manifests
              ? Option.some({ root: name, origin: 'default' as const })
              : Option.none()
          })
        )
    },
    loader: {
      peek: (name) => read(name).pipe(Effect.map((loaded) => loaded.manifest)),
      load: <A, E, R>(
        name: string,
        _root: string,
        use: (loaded: LoadedPlugin<PluginServices>) => Effect.Effect<A, E, R>
      ) => read(name).pipe(Effect.flatMap((loaded) => use({ ...loaded, importers: [] })))
    },
    extend: (services) => Effect.succeed(services)
  })
}

class HostCallFailed extends Data.TaggedError('HostCallFailed')<{
  readonly message: string
}> {}

const callHost = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({
    try: call,
    catch: (cause) => new HostCallFailed({ message: String(cause) })
  })

const infoIn = (plugins: ReadonlyArray<PluginInfo>, name: string) =>
  plugins.find((plugin) => plugin.name === name)

const followBundled = Effect.fnUntraced(function* (
  renderer: PluginRegistry,
  name: string,
  hostStatus: string | undefined,
  rendererStatus: string | undefined
) {
  if (hostStatus === 'Unloaded' && rendererStatus !== 'Unloaded') {
    yield* Effect.logInfo('Unloading renderer entry to follow the Host', { plugin: name })
    yield* renderer.unload(name)
  }
  if (hostStatus === 'Loaded' && rendererStatus === 'Unloaded') {
    yield* Effect.logInfo('Loading renderer entry to follow the Host', { plugin: name })
    yield* renderer.load(name)
  }
})

const forgetFolder = Effect.fnUntraced(function* (
  renderer: PluginRegistry,
  folders: FolderBundles,
  name: string
) {
  yield* Effect.logInfo('Unloading folder plugin renderer entry to follow the Host', {
    plugin: name
  })
  yield* renderer.unload(name)
  yield* Ref.update(folders, (bundles) => {
    const next = new Map(bundles)
    next.delete(name)
    return next
  })
})

const followFolder = Effect.fnUntraced(function* (
  renderer: PluginRegistry,
  host: Pick<PluginApi, 'readRendererBundle'>,
  folders: FolderBundles,
  name: string,
  hostInfo: PluginInfo | undefined
) {
  const known = (yield* Ref.get(folders)).get(name)
  const isServing = hostInfo?.status._tag === 'Loaded' && hostInfo.origin === 'override'
  const bundle = isServing ? yield* callHost(() => host.readRendererBundle(name)) : null
  if (bundle === null) {
    if (known !== undefined) yield* forgetFolder(renderer, folders, name)
    return
  }
  if (known?.revision === bundle.revision) return
  yield* Ref.update(folders, (bundles) => new Map(bundles).set(name, bundle))
  yield* Effect.logInfo('Loading folder plugin renderer entry to follow the Host', {
    plugin: name,
    revision: bundle.revision
  })
  yield* renderer.load(name)
})

const reconcile = Effect.fnUntraced(
  function* (
    renderer: PluginRegistry,
    host: Pick<PluginApi, 'list' | 'readRendererBundle'>,
    folders: FolderBundles,
    bundled: ReadonlySet<string>,
    names: ReadonlyArray<string>
  ) {
    const hostPlugins = yield* callHost(() => host.list())
    const rendererPlugins = yield* renderer.list()
    for (const name of names) {
      const hostInfo = infoIn(hostPlugins, name)
      if (bundled.has(name)) {
        const rendererStatus = infoIn(rendererPlugins, name)?.status._tag
        yield* followBundled(renderer, name, hostInfo?.status._tag, rendererStatus)
      } else {
        yield* followFolder(renderer, host, folders, name, hostInfo).pipe(
          Effect.catchTag('HostCallFailed', (error) =>
            Effect.logWarning('Could not read the renderer bundle', {
              plugin: name,
              message: error.message
            })
          )
        )
      }
    }
  },
  Effect.catchTag('HostCallFailed', (error) =>
    Effect.logWarning('Could not read the Host plugin list', { message: error.message })
  )
)

/**
 * Keeps `renderer` in step with the Host's plugins for as long as the surrounding scope is open:
 * when the Host reports a plugin `Unloaded`, its renderer entry is unloaded, so its pages and slot
 * fillers leave the UI; when the Host reports an `Unloaded` renderer entry's plugin `Loaded`, the
 * renderer entry is loaded. It compares every renderer entry and every Host plugin once when it
 * starts, then each plugin the Host reports a status change for. Pass `window.dia.plugins` as
 * `host`. Call it once, after `renderer.start()`. A reload of a bundled plugin that stays loaded
 * does not reload its renderer entry.
 *
 * `folders` is the `Ref` also passed to {@link makeRendererPlugins}. The follower also follows the
 * plugins dia does not ship: while the Host lists one `Loaded` from an override folder and has a renderer
 * bundle for it, the renderer entry runs that bundle, and loads again when the bundle's revision
 * changes; otherwise its renderer entry is unloaded and removed from `folders`.
 */
export const followHostPlugins = (
  renderer: PluginRegistry,
  host: Pick<PluginApi, 'list' | 'onStatusChanged' | 'readRendererBundle'>,
  folders: FolderBundles
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const pending = yield* Queue.unbounded<string>()
    const bundled = new Set((yield* renderer.list()).map((plugin) => plugin.name))
    const hostNames = yield* callHost(() => host.list()).pipe(
      Effect.map((plugins) => plugins.map((plugin) => plugin.name)),
      Effect.catchTag('HostCallFailed', (error) =>
        Effect.logWarning('Could not read the Host plugin list', { message: error.message }).pipe(
          Effect.as([])
        )
      )
    )
    Queue.offerAllUnsafe(pending, [...new Set([...bundled, ...hostNames])])
    yield* Effect.acquireRelease(
      Effect.sync(() => host.onStatusChanged(({ name }) => void Queue.offerUnsafe(pending, name))),
      (stopListening) => Effect.sync(stopListening)
    )
    yield* Stream.fromQueue(pending).pipe(
      Stream.runForEachArray((names) =>
        reconcile(renderer, host, folders, bundled, [...new Set(names)])
      ),
      Effect.forkScoped
    )
  })
