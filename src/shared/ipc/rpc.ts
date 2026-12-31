import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { ActivityId, ActivityInfo, ActivityNotFound } from '../domain/background-activity'
import { PluginInfo, PluginName, PluginOverrideResult } from '../plugin/manifest'
import { PluginCallAttempt, PluginCallError } from '../plugin/messages'
import { RendererBundle } from '../plugin/renderer-bundle'
import { HostEvent } from './contract'

/**
 * Version of the renderer-to-Host protocol, `MAJOR.MINOR.PATCH`. The renderer offers it as the
 * WebSocket subprotocol `dia.protocol.<version>`; the Host closes the connection with
 * {@link CLOSE_PROTOCOL_MISMATCH} unless the client offers exactly this version. Bump it whenever
 * {@link DiaRpcs} changes shape; while dia is in development, increment the patch version.
 */
export const PROTOCOL_VERSION = '0.0.46'

/** Prefix of the WebSocket subprotocol that carries the Host's token: `dia.token.<hex>`. */
export const TOKEN_SUBPROTOCOL_PREFIX = 'dia.token.'

/** Prefix of the WebSocket subprotocol that carries the client's {@link PROTOCOL_VERSION}. */
export const VERSION_SUBPROTOCOL_PREFIX = 'dia.protocol.'

/**
 * WebSocket close code the Host sends after accepting an upgrade whose client speaks a
 * different {@link PROTOCOL_VERSION}. Browsers report a refused upgrade as close code 1006 for
 * every cause, so a version mismatch is signalled with an application code instead.
 */
export const CLOSE_PROTOCOL_MISMATCH = 4001

/**
 * The Host's RPC surface. Every command takes a `commandId`; the plugin calls (`LoadPlugin`
 * on a loaded plugin reloads it) and the activity calls (`ListActivities`, `RunActivity`) are safe
 * to repeat and take none; a `RunActivity` sent while that run is in progress waits for it instead
 * of starting another. The session, model and adapter calls are `dia-runs` plugin calls, and the
 * project, tab and workspace calls are `dia-workspace` plugin calls, all made through `CallPlugin`
 * and `SubscribePlugin`;
 * `CallPlugin` takes none and runs a handler that plugin `plugin`'s `host` entry serves for `tag`,
 * with `payload` and the result encoded by the plugin's own schemas; it is resent like every query,
 * so the handler may run more than once; `call` carries the call's id, the same on every resend, and
 * whether this attempt is a resend;
 * `ReadRendererBundle` takes a plugin `name` and returns the renderer bundle the Host kept for a plugin loaded
 * from a folder, or null when it kept none;
 * `SubscribePlugin` is not a query: it streams the encoded values of a streaming call that plugin
 * `plugin`'s `host` entry serves for `tag`, the preload subscribes again after a lost connection,
 * and its handler may run more than once;
 * `SubscribeEvents` streams the platform's {@link HostEvent}s and replays none. Serve it
 * with `RpcServer` in the Host and call it with `RpcClient` from the preload.
 */
export const DiaRpcs = RpcGroup.make(
  Rpc.make('GetStoredSettings', { success: Schema.Record(Schema.String, Schema.Unknown) }),
  Rpc.make('ListPlugins', { success: Schema.Array(PluginInfo) }),
  Rpc.make('LoadPlugin', { payload: { name: PluginName }, success: PluginInfo }),
  Rpc.make('UnloadPlugin', { payload: { name: PluginName }, success: PluginInfo }),
  Rpc.make('SetPluginOverride', {
    payload: { name: PluginName, directory: Schema.String },
    success: PluginOverrideResult
  }),
  Rpc.make('ClearPluginOverride', { payload: { name: PluginName } }),
  Rpc.make('ReadRendererBundle', {
    payload: { name: PluginName },
    success: Schema.NullOr(RendererBundle)
  }),
  Rpc.make('ListActivities', { success: Schema.Array(ActivityInfo) }),
  Rpc.make('RunActivity', {
    payload: { plugin: PluginName, id: ActivityId },
    error: ActivityNotFound
  }),
  Rpc.make('CallPlugin', {
    payload: {
      plugin: PluginName,
      tag: Schema.NonEmptyString,
      payload: Schema.Unknown,
      call: PluginCallAttempt
    },
    success: Schema.Unknown,
    error: PluginCallError
  }),
  Rpc.make('SubscribePlugin', {
    payload: { plugin: PluginName, tag: Schema.NonEmptyString, payload: Schema.Unknown },
    success: Schema.Unknown,
    error: PluginCallError,
    stream: true
  }),
  Rpc.make('SubscribeEvents', { success: HostEvent, stream: true })
)
