import { DiaRpcs } from '@shared/ipc/rpc'
import { Effect, Option, Stream } from 'effect'
import { HostPlugins } from '../plugins/host-plugins'
import { callPlugin, subscribePlugin } from '../plugins/plugin-messages'
import { applyOverride, PluginSources } from '../plugins/plugin-sources'
import { RendererBundles } from '../plugins/renderer-bundles'
import { BackgroundActivities } from '../services/background-activities'
import { EventHub } from '../services/event-hub'
import { RunEventLog } from '../services/run-event-log'
import { SettingsStore } from '../services/settings-store'

/**
 * Builds the implementation of {@link DiaRpcs} on top of the Host's services. Requires
 * `SettingsStore`, `EventHub`, `HostPlugins`, `PluginSources`,
 * `RendererBundles`, `BackgroundActivities` and `RunEventLog`. Use
 * {@link DiaRpcHandlersLive} to serve it; call this directly to invoke handlers without a transport.
 */
export const makeDiaRpcHandlers = Effect.gen(function* () {
  const settings = yield* SettingsStore
  const hub = yield* EventHub
  const plugins = yield* HostPlugins
  const pluginSources = yield* PluginSources
  const rendererBundles = yield* RendererBundles
  const activities = yield* BackgroundActivities
  const paneChats = yield* RunEventLog

  return DiaRpcs.of({
    GetPaneChat: ({ paneId }) => paneChats.snapshot(paneId),
    GetStoredSettings: () => settings.getStoredSettings(),
    GetProjectsFolder: () => settings.getProjectsFolder().pipe(Effect.map(Option.getOrNull)),
    SetProjectsFolder: ({ folder }) => settings.setProjectsFolder(folder),
    ClearProjectsFolder: () => settings.clearProjectsFolder(),
    ListPlugins: () => plugins.list(),
    LoadPlugin: ({ name }) => plugins.load(name),
    UnloadPlugin: ({ name }) => plugins.unload(name),
    SetPluginOverride: ({ name, directory }) => applyOverride(pluginSources, name, directory),
    ClearPluginOverride: ({ name }) => pluginSources.clearOverride(name),
    ReadRendererBundle: ({ name }) => rendererBundles.read(name).pipe(Effect.map(Option.getOrNull)),
    ListActivities: () => activities.list,
    RunActivity: ({ plugin, id }) => activities.runNow(plugin, id),
    CallPlugin: (request) => callPlugin(plugins, request),
    SubscribePlugin: (request) => Stream.unwrap(subscribePlugin(plugins, request)),
    SubscribeEvents: ({ cursors }) => hub.subscribe(cursors)
  })
})

/**
 * Serves {@link DiaRpcs} with the handlers from {@link makeDiaRpcHandlers}. Provide it to an
 * `RpcServer` together with the services that effect requires.
 */
export const DiaRpcHandlersLive = DiaRpcs.toLayer(makeDiaRpcHandlers)
