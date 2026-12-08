import { TabNotFoundError } from '@shared/domain/project'
import { PluginStatusChanged } from '@shared/ipc/contract'
import { PLUGIN_MEMORY_LIMIT, type PluginInfo } from '@shared/plugin/manifest'
import {
  makePluginRegistry,
  PluginLoadError,
  type PluginRegistry
} from '@shared/plugin/plugin-registry'
import {
  ByteSize,
  Context,
  Deferred,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  SubscriptionRef
} from 'effect'
import type { Rpc } from 'effect/rpc'
import { AppWindow } from '../services/app-window'
import { BackgroundActivities } from '../services/background-activities'
import { makePluginDatabase } from '../services/database'
import { EventHub } from '../services/event-hub'
import { PathMoves, type PathsMovedHandler } from '../services/path-moves'
import { TabRenamer } from '../services/tab-renamer'
import { WorkspaceFeed } from '../services/workspace-feed'
import { type DiaTool, makePluginTools } from '../session/dia-tools'
import { makeDataMigrations } from './data-migrations'
import type { HostPluginContext } from './host-plugin-context'
import { makePluginControl } from './plugin-control'
import { makeHostPluginLoader } from './plugin-loader'
import { heapUsedAfterGc, makePluginMemoryGuard } from './plugin-memory-guard'
import { servePluginCall } from './plugin-messages'
import { makePluginModules } from './plugin-modules'
import { applyOverride, PluginSources } from './plugin-sources'
import { RendererBundles } from './renderer-bundles'

/**
 * The Host's plugin lifecycle: `load` opens a plugin (or replaces it when open), `unload` closes
 * it, `list` reports every plugin's origin and state. Plugin scopes close with the layer that
 * provides this service, so tear that layer down on shutdown. Provide it via
 * {@link makeHostPluginsLive}.
 */
export class HostPlugins extends Context.Service<HostPlugins, PluginRegistry>()('HostPlugins') {}

/**
 * Builds the live {@link HostPlugins} layer. Each plugin's context carries `events`, a live
 * subscription to the Host's {@link EventHub}; `dataDir`, the directory
 * `<userDataPath>/plugins/<name>`, created before the plugin's setup runs; `activities`,
 * registration with {@link BackgroundActivities} under the plugin's name; and `database`, which
 * opens `<dataDir>/data.db` only when the plugin calls it; `pluginsSettled`, which succeeds once `start` has settled every eager plugin; `workspace`, following
 * {@link WorkspaceFeed}; `window`, backed by {@link AppWindow}; `pluginTools`, the `plugin_*` tools over
 * this registry and `PluginSources`; `plugins`, a `PluginControl` over the same; and `onPathsMoved`, which subscribes the plugin to
 * {@link PathMoves} under its name; and `renameTab`, which renames a tab through {@link TabRenamer}. Before a plugin loads, its manifest's data migrations run
 * (see `makeDataMigrations`). Every plugin state
 * change is published to the hub as a `PluginStatusChanged` event, and so is every successful load
 * that kept, replaced or removed the plugin's renderer bundle (see {@link RendererBundles}). Each
 * load runs inside `RendererBundles.within`. `pluginApiPath` is the
 * absolute path of the built module that `import '@dia/plugin'` resolves to inside a plugin
 * (`out/main/plugin-api.js`). Build the layer once per process, because it installs a
 * process-wide resolution hook. Requires `PluginSources`, `RendererBundles`, `EventHub`, `BackgroundActivities`,
 * `WorkspaceFeed`, `AppWindow`, `PathMoves`, `TabRenamer`, `FileSystem` and `Path`.
 */
export const makeHostPluginsLive = (pluginApiPath: string, userDataPath: string) =>
  Layer.effect(
    HostPlugins,
    Effect.gen(function* () {
      const sources = yield* PluginSources
      const hub = yield* EventHub
      const activities = yield* BackgroundActivities
      const workspaceFeed = yield* WorkspaceFeed
      const appWindow = yield* AppWindow
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const pluginApiUrl = yield* path.toFileUrl(pluginApiPath).pipe(Effect.orDie)
      const pathMoves = yield* PathMoves
      const tabRenamer = yield* TabRenamer
      const modules = makePluginModules(pluginApiUrl.href)
      const migrate = yield* makeDataMigrations(userDataPath, modules.importEntry)
      const bundles = yield* RendererBundles
      const baseLoader = yield* makeHostPluginLoader(modules, migrate)
      const revisionOf = (name: string) =>
        bundles.read(name).pipe(Effect.map(Option.map((bundle) => bundle.revision)))
      const loader: typeof baseLoader = {
        ...baseLoader,
        load: (name, root, use) =>
          baseLoader.load(name, root, (loaded) =>
            Effect.gen(function* () {
              const before = yield* revisionOf(name)
              const result = yield* bundles.within(root, loaded.manifest, use(loaded))
              const after = yield* revisionOf(name)
              if (!Equal.equals(before, after)) {
                yield* hub.publish(PluginStatusChanged.make({ name }))
              }
              return result
            })
          )
      }
      const settled = yield* Deferred.make<void>()
      const registry = yield* makePluginRegistry<HostPluginContext>({
        catalog: sources,
        loader,
        memory: makePluginMemoryGuard({
          limit: ByteSize.toNumberUnsafe(PLUGIN_MEMORY_LIMIT),
          heapUsed: heapUsedAfterGc
        }),
        extend: (services) => {
          const dataDir = path.join(userDataPath, 'plugins', services.name)
          const served = new Set<string>()
          return fs.makeDirectory(dataDir, { recursive: true }).pipe(
            Effect.mapError(
              (error) =>
                new PluginLoadError({
                  message: `Could not create the plugin data directory ${dataDir}: ${error.message}`
                })
            ),
            Effect.as({
              ...services,
              events: hub.subscribe({}),
              workspace: SubscriptionRef.changes(workspaceFeed),
              renameTab: (paneId, name) =>
                Effect.gen(function* () {
                  yield* Effect.logInfo('Plugin renames a tab', {
                    plugin: services.name,
                    paneId,
                    name
                  })
                  const rename = yield* Ref.get(tabRenamer)
                  if (Option.isNone(rename)) {
                    return yield* new TabNotFoundError({ paneId })
                  }
                  yield* rename.value(paneId, name)
                }),
              window: {
                attended: appWindow.attended,
                notify: appWindow.notify,
                captureHtml: appWindow.captureHtml
              },
              pluginTools: (
                turnEnded: (runId: string) => Effect.Effect<void>
              ): ReadonlyArray<DiaTool> =>
                makePluginTools(
                  {
                    reload: (name): Effect.Effect<PluginInfo> => registry.load(name),
                    setOverride: (name, directory) => applyOverride(sources, name, directory),
                    clearOverride: (name) => sources.clearOverride(name)
                  },
                  { plugin: services.name, turnEnded }
                ),
              plugins: makePluginControl({
                list: (): Effect.Effect<ReadonlyArray<PluginInfo>> => registry.list(),
                load: (name): Effect.Effect<PluginInfo> => registry.load(name),
                peek: loader.peek,
                setOverride: (name, directory) => applyOverride(sources, name, directory)
              }),
              dataDir,
              onPathsMoved: (handle: PathsMovedHandler) =>
                pathMoves.subscribe(services.name, handle),
              pluginsSettled: Deferred.await(settled),
              activities: {
                register: (spec) => activities.register(services.name, spec)
              },
              database: makePluginDatabase(path.join(dataDir, 'data.db'), services.name),
              serve: <R extends Rpc.AnyWithProps>(
                rpc: R,
                handler: Parameters<typeof servePluginCall<R>>[3]
              ) => servePluginCall(services, served, rpc, handler)
            })
          )
        },
        onChange: (changed) =>
          Effect.forEach(
            changed,
            (info) => hub.publish(PluginStatusChanged.make({ name: info.name })),
            {
              discard: true
            }
          ),
        onStartup: appWindow.reportStartup
      })
      return {
        ...registry,
        start: () =>
          registry.start().pipe(
            Effect.ensuring(Deferred.succeed(settled, undefined)),
            Effect.tap(() => Effect.logDebug('Plugins settled signalled'))
          )
      }
    })
  )
