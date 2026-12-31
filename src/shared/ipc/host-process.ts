import { Schema } from 'effect'
import { HtmlCaptureOutcome, HtmlCaptureRequest } from '../domain/html-capture'
import { PluginNotification } from '../domain/notification'
import { PluginStartupEvent } from '../domain/startup'
import { PathsMoved } from '../plugin/paths-moved'

/**
 * Name of the environment variable main sets on the Host to the unpacked esbuild binary in a
 * packaged build. Absent when running unpackaged. The Host removes it at startup, so no process
 * the Host starts inherits it.
 */
export const ESBUILD_BINARY_PATH_ENV = 'DIA_ESBUILD_BINARY_PATH'

/**
 * First message the Host sends: it has registered its module loader and is listening on
 * `parentPort`. Main replies with {@link HostInit} only after receiving it, because a message
 * posted earlier could be lost.
 */
export const HostBooted = Schema.TaggedStruct('Booted', {})
export type HostBooted = typeof HostBooted.Type

/**
 * Message main sends to the Host over `parentPort`, carrying everything the Host needs
 * that main alone knows: where to keep state (`userDataPath`), where the plugins shipped with dia live (`pluginsRoot`), the built module plugins import as `@dia/plugin` (`pluginApiPath`), where to write logs (`logFilePath`), whether this is a development build,
 * which `Origin` values its WebSocket accepts (`allowedOrigins`), and the move of an earlier profile
 * folder that the Host records once (`profileMove`; null when this build has no earlier folder or
 * this launch uses it). The Host starts listening only after it receives this.
 */
export const HostInit = Schema.TaggedStruct('Init', {
  userDataPath: Schema.String,
  pluginsRoot: Schema.String,
  pluginApiPath: Schema.String,
  logFilePath: Schema.String,
  isDev: Schema.Boolean,
  allowedOrigins: Schema.Array(Schema.String),
  profileMove: Schema.NullOr(PathsMoved)
})
export type HostInit = typeof HostInit.Type

/**
 * Message main sends to the Host to ask it to end every session, remove worktrees and reply with
 * {@link HostShutdownComplete}, so quitting never leaves a session to be killed and reported as a
 * crash.
 */
export const HostShutdown = Schema.TaggedStruct('Shutdown', {})
export type HostShutdown = typeof HostShutdown.Type

/**
 * Message main sends to the Host whenever the user may have started or stopped looking at dia's
 * window, and once after every Host start: `attended` is true while the window is shown, not
 * minimised and focused.
 */
export const WindowAttention = Schema.TaggedStruct('WindowAttention', { attended: Schema.Boolean })
export type WindowAttention = typeof WindowAttention.Type

/** Message main sends to the Host when the user clicks the notification `id` of `plugin`. */
export const NotificationClicked = Schema.TaggedStruct('NotificationClicked', {
  plugin: Schema.String,
  id: Schema.String
})
export type NotificationClicked = typeof NotificationClicked.Type

/** Message main sends to the Host with the `outcome` of the {@link CaptureHtml} with `requestId`. */
export const HtmlCaptured = Schema.TaggedStruct('HtmlCaptured', {
  requestId: Schema.String,
  outcome: HtmlCaptureOutcome
})
export type HtmlCaptured = typeof HtmlCaptured.Type

/** Every message main may send to the Host over `parentPort`. */
export const MainToHostMessage = Schema.Union([
  HostInit,
  HostShutdown,
  WindowAttention,
  NotificationClicked,
  HtmlCaptured
])
export type MainToHostMessage = typeof MainToHostMessage.Type

/**
 * Message the Host sends once its WebSocket is listening: the loopback `port` it bound and the
 * `token` clients must present. Neither travels through argv or environment variables.
 */
export const HostReady = Schema.TaggedStruct('Ready', {
  port: Schema.Finite,
  token: Schema.String
})
export type HostReady = typeof HostReady.Type

/** Message the Host sends after finishing the shutdown requested by {@link HostShutdown}. */
export const HostShutdownComplete = Schema.TaggedStruct('ShutdownComplete', {})
export type HostShutdownComplete = typeof HostShutdownComplete.Type

/** Message the Host sends to have main show `plugin`'s `notification` as an OS notification. */
export const Notify = Schema.TaggedStruct('Notify', {
  plugin: Schema.String,
  notification: PluginNotification
})
export type Notify = typeof Notify.Type

/** Message the Host sends with one step of the plugin kernel's startup, for main's startup log. */
export const StartupProgress = Schema.TaggedStruct('StartupProgress', { event: PluginStartupEvent })
export type StartupProgress = typeof StartupProgress.Type

/**
 * Message the Host sends to have main render and screenshot `request`. Main answers that Host
 * with {@link HtmlCaptured} carrying the same `requestId`, unless the Host exits first.
 */
export const CaptureHtml = Schema.TaggedStruct('CaptureHtml', {
  requestId: Schema.String,
  request: HtmlCaptureRequest
})
export type CaptureHtml = typeof CaptureHtml.Type

/** Every message the Host may send to main over `parentPort`. */
export const HostToMainMessage = Schema.Union([
  HostBooted,
  HostReady,
  HostShutdownComplete,
  Notify,
  StartupProgress,
  CaptureHtml
])
export type HostToMainMessage = typeof HostToMainMessage.Type
