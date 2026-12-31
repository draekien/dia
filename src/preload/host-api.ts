import { ActivityInfo, ActivityNotFound } from '@shared/domain/background-activity'
import {
  ActivitiesChanged,
  type ActivityNotFoundJson,
  type DiaApi,
  type HostEvent,
  type PluginCallResultJson,
  type PluginSubscriptionEndJson
} from '@shared/ipc/contract'
import type { DiaRpcs } from '@shared/ipc/rpc'
import {
  PluginCallError,
  PluginSubscriptionDone,
  PluginSubscriptionEnd,
  PluginSubscriptionFailure
} from '@shared/plugin/messages'
import { Duration, Effect, Fiber, Ref, Schedule, Schema, Stream } from 'effect'
import type { RpcClient, RpcClientError } from 'effect/rpc'

/** The typed client of the Host's RPC surface. */
export type DiaRpcClient = RpcClient.FromGroup<typeof DiaRpcs, RpcClientError.RpcClientError>

/**
 * The part of `window.dia` that talks to the Host. Window-level operations (title bar, DevTools,
 * updater, version) are not part of it.
 */
export type HostApi = Omit<
  DiaApi,
  | 'setTitleBarOverlay'
  | 'getAppVersion'
  | 'getUpdateStatus'
  | 'checkForUpdates'
  | 'installUpdate'
  | 'toggleDevTools'
  | 'onUpdateStatusChanged'
  | 'getStartupLog'
  | 'onStartupLogChanged'
  | 'revealPath'
  | 'pickFile'
  | 'pathForFile'
>

/**
 * Everything {@link makeHostApi} needs from its environment. `client` resolves once the Host
 * connection is open. `pickDirectory` opens
 * the native directory picker starting at the given path. `newRequestId` mints the identifier
 * that makes a resent command idempotent, and the id of a plugin call. `warn` reports failures that have no caller to throw
 * to.
 */
export interface HostApiDeps {
  readonly client: Effect.Effect<DiaRpcClient>
  readonly pickDirectory: (defaultPath: string | null) => Promise<string | null>
  readonly newRequestId: () => string
  readonly warn: (message: string, detail?: unknown) => void
}

/** How long a command or query keeps being resent while the Host connection is down. */
export const RESEND_WINDOW = Duration.seconds(30)

const RESEND_INTERVAL = Duration.millis(500)
const RESUBSCRIBE_INTERVAL = Duration.seconds(1)

const resendSchedule = Schedule.spaced(RESEND_INTERVAL).pipe(
  Schedule.upTo({ duration: RESEND_WINDOW })
)

/**
 * Builds the Host-backed half of `window.dia` over an RPC client and starts consuming the Host's
 * event stream in the background.
 *
 * A command or query is resent while the connection is down, for up to {@link RESEND_WINDOW}. A
 * plugin call is resent under one call id, marked as a resend after its first attempt. The event
 * stream carries platform events only and replays none; after a dropped connection it resubscribes
 * and reports the background activities as changed, so they are read again.
 *
 * Values cross `contextBridge`, which drops prototypes, so every result is plain data: a typed
 * error resolves in its encoded form, and only a lost connection is retried. `plugins.stream` is
 * not retried at all: it rejects when the connection drops.
 */
const encodeActivities = Schema.encodeSync(Schema.Array(ActivityInfo))
const encodeActivityNotFound = Schema.encodeSync(ActivityNotFound)
const encodePluginCallError = Schema.encodeSync(PluginCallError)
const encodeSubscriptionEnd = Schema.encodeSync(PluginSubscriptionEnd)
const isPluginCallError = Schema.is(PluginCallError)
const untilServed = (error: unknown): boolean =>
  !isPluginCallError(error) || error._tag === 'PluginNotServing'

export const makeHostApi = (deps: HostApiDeps): HostApi => {
  const eventListeners = new Set<(event: HostEvent) => void>()

  const dispatch = (event: HostEvent): void => {
    for (const listener of eventListeners) listener(event)
  }

  const query = <A>(call: (client: DiaRpcClient) => Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(
      deps.client.pipe(Effect.flatMap(call), Effect.retry(resendSchedule), Effect.orDie)
    )

  const consume = Effect.gen(function* () {
    const connectedBefore = yield* Ref.make(false)

    const refreshAfterReconnect = Effect.gen(function* () {
      const reconnecting = yield* Ref.getAndSet(connectedBefore, true)
      if (!reconnecting) return
      dispatch(ActivitiesChanged.make({}))
    })

    const subscribeOnce = Effect.gen(function* () {
      const client = yield* deps.client
      yield* refreshAfterReconnect
      yield* client
        .SubscribeEvents()
        .pipe(Stream.runForEach((event) => Effect.sync(() => dispatch(event))))
    })

    yield* subscribeOnce.pipe(
      Effect.catch((error) =>
        Effect.sync(() => deps.warn('Host event stream dropped; resubscribing', error))
      ),
      Effect.repeat(Schedule.spaced(RESUBSCRIBE_INTERVAL))
    )
  })

  void Effect.runFork(consume)

  const subscribePlugin = (
    plugin: string,
    tag: string,
    payload: unknown,
    onValue: (value: unknown) => void,
    onEnd: (end: PluginSubscriptionEndJson) => void
  ): (() => void) => {
    const subscribeOnce = Effect.gen(function* () {
      const client = yield* deps.client
      yield* client
        .SubscribePlugin({ plugin, tag, payload })
        .pipe(Stream.runForEach((value) => Effect.sync(() => onValue(value))))
      return PluginSubscriptionDone.make({})
    }).pipe(
      Effect.catchTag(
        ['PluginNotServing', 'PluginCallInvalid', 'PluginCallFailed'],
        (error): Effect.Effect<PluginSubscriptionEnd> =>
          Effect.succeed(PluginSubscriptionFailure.make({ error }))
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          deps.warn('Plugin subscription dropped; resubscribing', { plugin, tag, error })
        )
      ),
      Effect.retry(Schedule.spaced(RESUBSCRIBE_INTERVAL)),
      Effect.flatMap((end) => Effect.sync(() => onEnd(encodeSubscriptionEnd(end))))
    )
    const fiber = Effect.runFork(subscribeOnce)
    return () => void Effect.runFork(Fiber.interrupt(fiber))
  }

  const streamPlugin = (
    plugin: string,
    tag: string,
    payload: unknown,
    onValue: (value: unknown) => void
  ): Promise<PluginSubscriptionEndJson> =>
    Effect.runPromise(
      deps.client.pipe(
        Effect.flatMap((client) =>
          client
            .SubscribePlugin({ plugin, tag, payload })
            .pipe(Stream.runForEach((value) => Effect.sync(() => onValue(value))))
        ),
        Effect.as<PluginSubscriptionEnd>(PluginSubscriptionDone.make({})),
        Effect.catchTag(
          ['PluginNotServing', 'PluginCallInvalid', 'PluginCallFailed'],
          (error): Effect.Effect<PluginSubscriptionEnd> =>
            Effect.succeed(PluginSubscriptionFailure.make({ error }))
        ),
        Effect.map((end) => encodeSubscriptionEnd(end))
      )
    )

  const callIn = (
    plugin: string,
    tag: string,
    payload: unknown,
    resendWhile: (error: unknown) => boolean = untilServed
  ) => {
    const id = deps.newRequestId()
    let sent = false
    return deps.client.pipe(
      Effect.flatMap((client) =>
        Effect.suspend(() => {
          const call = { id, resent: sent }
          sent = true
          return client.CallPlugin({ plugin, tag, payload, call })
        })
      ),
      Effect.retry({
        schedule: resendSchedule,
        while: resendWhile
      })
    )
  }

  const callResult = (call: ReturnType<typeof callIn>): Promise<PluginCallResultJson> =>
    Effect.runPromise(
      call.pipe(
        Effect.map((value): PluginCallResultJson => ({ _tag: 'Success', value })),
        Effect.catchTag(
          ['PluginNotServing', 'PluginCallInvalid', 'PluginCallFailed'],
          (error): Effect.Effect<PluginCallResultJson> =>
            Effect.succeed({ _tag: 'Failure', error: encodePluginCallError(error) })
        ),
        Effect.orDie
      )
    )

  const subscribeTo = <E extends HostEvent['_tag']>(
    tag: E,
    listener: (event: Extract<HostEvent, { _tag: E }>) => void
  ): (() => void) => {
    const wrapped = (event: HostEvent): void => {
      if (event._tag === tag) listener(event as Extract<HostEvent, { _tag: E }>)
    }
    eventListeners.add(wrapped)
    return () => eventListeners.delete(wrapped)
  }

  return {
    plugins: {
      list: () => query((client) => client.ListPlugins()),
      load: (name) => query((client) => client.LoadPlugin({ name })),
      unload: (name) => query((client) => client.UnloadPlugin({ name })),
      setOverride: (name, directory) =>
        query((client) => client.SetPluginOverride({ name, directory })),
      clearOverride: (name) => query((client) => client.ClearPluginOverride({ name })),
      readRendererBundle: (name) => query((client) => client.ReadRendererBundle({ name })),
      onStatusChanged: (listener) => subscribeTo('PluginStatusChanged', listener),
      call: (plugin, tag, payload) =>
        callResult(callIn(plugin, tag, payload, (error) => !isPluginCallError(error))),
      callWhenServed: (plugin, tag, payload) => callResult(callIn(plugin, tag, payload)),
      subscribe: subscribePlugin,
      stream: streamPlugin
    },
    activities: {
      list: () => query((client) => client.ListActivities().pipe(Effect.map(encodeActivities))),
      run: (plugin, id) =>
        query((client) =>
          client.RunActivity({ plugin, id }).pipe(
            Effect.as<ActivityNotFoundJson | null>(null),
            Effect.catchTag('ActivityNotFound', (error) =>
              Effect.succeed(encodeActivityNotFound(error))
            )
          )
        ),
      onChanged: (listener) => subscribeTo('ActivitiesChanged', () => listener())
    },
    pickDirectory: (startIn) => deps.pickDirectory(startIn ?? null),
    storedSettings: () => query((client) => client.GetStoredSettings())
  }
}
