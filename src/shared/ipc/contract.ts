import { Schema } from 'effect'
import type { ActivityInfo, ActivityNotFound } from '../domain/background-activity'
import { StartupLog } from '../domain/startup'
import { UpdateStatus } from '../domain/update'
import { type PluginInfo, PluginName, type PluginOverrideResult } from '../plugin/manifest'
import type { PluginCallError, PluginSubscriptionEnd } from '../plugin/messages'
import type { RendererBundle } from '../plugin/renderer-bundle'

/**
 * Electron IPC channel names shared by main, preload, and renderer. Only window duties travel
 * over Electron IPC; every Host operation goes over its WebSocket
 * (see `DiaRpcs`). `event` carries updater status pushed from main; `getHostConnection` returns
 * the Host's {@link HostConnection}; `chooseDirectory` and `chooseFile` open the native directory
 * or file picker given a default path; `setTitleBarOverlay` recolours the native window-control glyphs when the
 * theme changes; `getAppVersion`/`getUpdateStatus`/`checkForUpdates`/`installUpdate` read the
 * running version and drive the self-updater; `toggleDevTools` opens or closes the renderer's
 * DevTools (dia's custom title bar has no native menu to do so); `revealPath` shows a file or
 * directory in the system file manager.
 */
export const CHANNEL = {
  event: 'dia:event',
  getHostConnection: 'dia:getHostConnection',
  chooseDirectory: 'dia:chooseDirectory',
  chooseFile: 'dia:chooseFile',
  setTitleBarOverlay: 'dia:setTitleBarOverlay',
  getAppVersion: 'dia:getAppVersion',
  getUpdateStatus: 'dia:getUpdateStatus',
  getStartupLog: 'dia:getStartupLog',
  checkForUpdates: 'dia:checkForUpdates',
  installUpdate: 'dia:installUpdate',
  toggleDevTools: 'dia:toggleDevTools',
  revealPath: 'dia:revealPath'
} as const

/**
 * Where and how the renderer reaches the Host: the loopback `port` its WebSocket listens on and
 * the `token` the client presents as the subprotocol `dia.token.<token>`. Main obtains it from
 * the Host at startup and hands it to the preload over {@link CHANNEL}.getHostConnection.
 */
export const HostConnection = Schema.Struct({
  port: Schema.Finite,
  token: Schema.String
})
export type HostConnection = typeof HostConnection.Type

/**
 * What the renderer pushes to the main process (over `setTitleBarOverlay`) so the OS-drawn
 * window-control glyphs match the active theme. The renderer sends only `symbolColor`, a CSS colour
 * string the platform title-bar overlay accepts (hex/rgb, not `oklch`); main fixes the overlay
 * background as transparent so the app draws beneath the controls.
 */
export const TitleBarOverlayColors = Schema.Struct({
  symbolColor: Schema.String
})
export type TitleBarOverlayColors = typeof TitleBarOverlayColors.Type

/**
 * Event pushed to the renderer whenever the app's background self-update
 * changes state (checking, downloading, ready to install, up to date, or
 * errored). `status` is the full current {@link UpdateStatus} and replaces the
 * renderer's held value. Drives the header update indicator and the About
 * dialog's update line.
 */
export const UpdateStatusChanged = Schema.TaggedStruct('UpdateStatusChanged', {
  status: UpdateStatus
})
export type UpdateStatusChanged = typeof UpdateStatusChanged.Type

/**
 * Event pushed to the renderer each time main records a startup step. `log` is the whole
 * {@link StartupLog} of the current Host run and replaces the renderer's held log. Drives the
 * startup stream shown until the workspace loads.
 */
export const StartupLogChanged = Schema.TaggedStruct('StartupLogChanged', { log: StartupLog })
export type StartupLogChanged = typeof StartupLogChanged.Type

/**
 * Event pushed to the renderer whenever the state of plugin `name` changes (it started loading,
 * finished loading, failed, was unloaded, or began waiting for a service). It carries no state:
 * read the current one with `window.dia.plugins.list`. Never replayed after a reconnect, so
 * re-read the list when the connection returns.
 */
export const PluginStatusChanged = Schema.TaggedStruct('PluginStatusChanged', {
  name: PluginName
})
export type PluginStatusChanged = typeof PluginStatusChanged.Type

/**
 * Event pushed to the renderer whenever a background activity is registered, removed, or changes
 * state. It carries no state: read the current list with `window.dia.activities.list`. Never
 * replayed; the preload raises it itself after a reconnect so listeners re-read the list.
 */
export const ActivitiesChanged = Schema.TaggedStruct('ActivitiesChanged', {})
export type ActivitiesChanged = typeof ActivitiesChanged.Type

/** Every event the Host's event stream carries: the platform events of `SubscribeEvents`. */
export const HostEvent = Schema.Union([PluginStatusChanged, ActivitiesChanged])
export type HostEvent = typeof HostEvent.Type

/**
 * Union of every event pushed to the renderer, by the Host's event stream or
 * by main for updater status. Renderer handlers should match on the `_tag` field to
 * dispatch.
 */
export const IpcEvent = Schema.Union([...HostEvent.members, UpdateStatusChanged, StartupLogChanged])
export type IpcEvent = typeof IpcEvent.Type

/**
 * The plugin lifecycle calls of `window.dia.plugins`, served by the Host. Each call resolves
 * with the plugin's resulting state; failures to load are reported in the state, not thrown.
 */
export interface PluginApi {
  /** Every known plugin with where it loads from and its state. */
  list(): Promise<ReadonlyArray<PluginInfo>>
  /** Opens a plugin, or reloads it when it is already open. A failure is a `Failed` status in the result. */
  load(name: string): Promise<PluginInfo>
  /** Closes a plugin; plugins that depend on a service it provides wait until it is loaded again. */
  unload(name: string): Promise<PluginInfo>
  /** Points a plugin at a source directory; nothing is loaded until `load`. Resolves `Rejected` with the reason when the directory cannot be a plugin source. */
  setOverride(name: string, directory: string): Promise<PluginOverrideResult>
  /** Returns a plugin to the copy shipped with dia; nothing is loaded until `load`. */
  clearOverride(name: string): Promise<void>
  /**
   * The renderer bundle the Host kept at the last successful load of plugin `name`, a plugin dia
   * does not ship that loads from a folder; null when the Host kept none. Run it with
   * `evaluateBundle`.
   */
  readRendererBundle(name: string): Promise<RendererBundle | null>
  /**
   * Subscribes to plugin state changes, including each plugin finishing its load while the Host
   * starts. The listener receives the plugin's name; call `list` for the new state. Returns a
   * function that stops listening.
   */
  onStatusChanged(listener: (event: PluginStatusChanged) => void): () => void
  /**
   * Runs the handler plugin `plugin`'s `host` entry serves for `tag` with `payload`, a value
   * encoded with the call's payload schema. Resolves the encoded result, or the failure as plain
   * data. Each call has one id; a resend after a lost connection reaches the handler with that id
   * marked as a resend. A renderer plugin calls it through `callHost`, never directly.
   */
  call(plugin: string, tag: string, payload: unknown): Promise<PluginCallResultJson>
  /**
   * As `call`, but while the plugin is not serving `tag` it keeps trying for up to 30 seconds,
   * every attempt under the same call id. A renderer plugin calls it through
   * `callHostWhenServed`, never directly.
   */
  callWhenServed(plugin: string, tag: string, payload: unknown): Promise<PluginCallResultJson>
  /**
   * Follows the streaming call plugin `plugin`'s `host` entry serves for `tag` with `payload`, a
   * value encoded with the call's payload schema. `onValue` receives each encoded value,
   * starting with the current state. `onEnd` receives how the stream ended: a failure as plain
   * data, or completion. After a lost Host connection the subscription starts again by itself
   * and `onEnd` is not called. A renderer plugin follows a call through `followHost`, never
   * directly. Returns a function that ends the subscription.
   */
  subscribe(
    plugin: string,
    tag: string,
    payload: unknown,
    onValue: (value: unknown) => void,
    onEnd: (end: PluginSubscriptionEndJson) => void
  ): () => void
  /**
   * As `subscribe`, but the call is sent once: it is never sent again, neither after a lost Host
   * connection, which rejects, nor while the plugin is not serving `tag`, which resolves a
   * failure. Resolves how the stream ended. Use it for a streaming call that must not run twice.
   */
  stream(
    plugin: string,
    tag: string,
    payload: unknown,
    onValue: (value: unknown) => void
  ): Promise<PluginSubscriptionEndJson>
}

/** A `PluginSubscriptionEnd` as plain data, as `window.dia.plugins.subscribe` delivers it to `onEnd`. */
export type PluginSubscriptionEndJson = typeof PluginSubscriptionEnd.Encoded

/** The outcome of `window.dia.plugins.call`, as plain data. */
export type PluginCallResultJson =
  | { readonly _tag: 'Success'; readonly value: unknown }
  | { readonly _tag: 'Failure'; readonly error: typeof PluginCallError.Encoded }

/** An `ActivityInfo` as plain data, with dates as ISO strings, as `window.dia.activities` delivers it. */
export type ActivityInfoJson = typeof ActivityInfo.Encoded

/** An `ActivityNotFound` refusal as plain data, as `window.dia.activities.run` resolves it. */
export type ActivityNotFoundJson = typeof ActivityNotFound.Encoded

/** The background activity calls of `window.dia.activities`, served by the Host. */
export interface ActivityApi {
  /** Every registered background activity of every loaded plugin. */
  list(): Promise<ReadonlyArray<ActivityInfoJson>>
  /**
   * Runs activity `id` of `plugin` now, or waits for its run in progress. Resolves `null` when the
   * run has ended, or the refusal when no loaded plugin registered that activity.
   */
  run(plugin: string, id: string): Promise<ActivityNotFoundJson | null>
  /**
   * Subscribes to activity changes (registered, removed, started, finished), including after a
   * reconnect. The listener receives nothing; call `list` for the new state. Returns a function
   * that stops listening.
   */
  onChanged(listener: () => void): () => void
}

/**
 * Shape of the `window.dia` bridge the preload script exposes to the renderer.
 * The single source of truth for that surface: preload's implementation is
 * checked against this interface, and the renderer's ambient `Window.dia`
 * declaration imports it directly, so the two can't drift apart.
 */
export interface DiaApi {
  readonly plugins: PluginApi
  readonly activities: ActivityApi
  /** The absolute path of a `File` from a drop, paste or file input; empty for a file with no path, such as a pasted screenshot. */
  pathForFile(file: object): string
  /** Shows the file or directory at `path`, selected, in the system file manager; does nothing when it does not exist. */
  revealPath(path: string): Promise<void>
  /**
   * Opens the native folder picker, in `startIn` when it is given and names an existing directory,
   * and resolves the chosen path, or `null` when the user cancels.
   */
  pickDirectory(startIn?: string | null): Promise<string | null>
  /** Opens the native file picker and resolves the chosen path, or `null` when the user cancels. */
  pickFile(): Promise<string | null>
  /**
   * Every key of `settings.json` except `pluginOverrides`, as the file holds it; empty when the
   * file cannot be read. Read a setting from it only to copy it to the store that now owns it.
   */
  storedSettings(): Promise<Readonly<Record<string, unknown>>>
  setTitleBarOverlay(colors: TitleBarOverlayColors): void
  getAppVersion(): Promise<string>
  getUpdateStatus(): Promise<UpdateStatus>
  checkForUpdates(): void
  installUpdate(): void
  toggleDevTools(): void
  onUpdateStatusChanged(listener: (event: UpdateStatusChanged) => void): () => void
  /** The startup steps of the current Host run that main has recorded so far. */
  getStartupLog(): Promise<StartupLog>
  /** Calls `listener` with the whole startup log each time main records a step; returns the unsubscribe function. */
  onStartupLogChanged(listener: (log: StartupLog) => void): () => void
}
