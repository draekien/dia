// @effect-diagnostics-next-line nodeBuiltinImport:off -- composes the unpacked esbuild binary path from Electron's resourcesPath outside any Effect.
import { join } from 'node:path'
import {
  HtmlCaptureFailed,
  type HtmlCaptureOutcome,
  type HtmlCaptureRequest
} from '@shared/domain/html-capture'
import type { PluginNotification } from '@shared/domain/notification'
import {
  HostReadyReached,
  HostServicesStarting,
  HostStarted,
  HostStarting,
  type StartupEvent
} from '@shared/domain/startup'
import type { HostConnection } from '@shared/ipc/contract'
import {
  type CaptureHtml,
  ESBUILD_BINARY_PATH_ENV,
  type HostInit,
  HostShutdown,
  HostToMainMessage,
  HtmlCaptured,
  MainToHostMessage
} from '@shared/ipc/host-process'
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Option,
  Queue,
  Ref,
  Result,
  Schema,
  type Scope,
  Stream,
  SubscriptionRef
} from 'effect'
import { type UtilityProcess, utilityProcess } from 'electron'

const encodeToHost = Schema.encodeSync(MainToHostMessage)
const decodeFromHost = Schema.decodeUnknownResult(HostToMainMessage)

const RESTART_DELAY = Duration.seconds(1)
const READY_TIMEOUT = Duration.seconds(30)
const SHUTDOWN_TIMEOUT = Duration.seconds(10)

/**
 * Handle on the supervised Host process returned by {@link startHostProcess}. `connection`
 * completes with the Host's current {@link HostConnection}, waiting while the Host is starting or
 * restarting. `shutdown` asks the Host to end every session and exit, then kills it if it
 * does not within a timeout, and stops restarting it. `send` posts a message to the running Host,
 * and drops it while no Host runs.
 */
export interface HostProcess {
  readonly connection: Effect.Effect<HostConnection>
  readonly shutdown: Effect.Effect<void>
  readonly send: (message: MainToHostMessage) => Effect.Effect<void>
}

/**
 * Path of the unpacked esbuild binary the Host's tsx loader needs in a packaged build, where
 * esbuild cannot run from inside `app.asar`. `undefined` when running unpackaged.
 */
export const resolveEsbuildBinaryPath = (isPackaged: boolean): string | undefined => {
  if (!isPackaged) return undefined
  const unpackedModules = join(process.resourcesPath, 'app.asar.unpacked', 'node_modules')
  const platformPackage = join(unpackedModules, '@esbuild', `${process.platform}-${process.arch}`)
  return process.platform === 'win32'
    ? join(platformPackage, 'esbuild.exe')
    : join(platformPackage, 'bin', 'esbuild')
}

/**
 * Starts the Host as an Electron `utilityProcess` running `options.hostEntry`, hands it
 * `options.init` once it announces it is booted, and restarts it when it exits unexpectedly.
 * `onRestarted` runs after every restart once the new Host is ready, so the caller can make the
 * renderer reconnect to the new port and token. `readyMessages` runs each time a Host becomes
 * ready, and the messages it returns are sent to that Host. `onNotify` runs for each notification
 * the Host asks main to show. `onStartup` runs, in order, for each startup step of every Host run:
 * the fork, the Host's first message, the hand-over of {@link HostInit}, each step the Host's plugin
 * kernel reports, and `Ready` (before `connection` completes). `onCaptureHtml` runs for each
 * HTML capture a ready Host asks for, and its outcome is sent back to that Host; a Host that exits
 * first never receives it. The returned {@link HostProcess} lives in the surrounding scope.
 */
export const startHostProcess = Effect.fn('HostProcess.start')(function* (options: {
  readonly hostEntry: string
  readonly init: HostInit
  readonly esbuildBinaryPath: string | undefined
  readonly onRestarted: Effect.Effect<void>
  readonly readyMessages: Effect.Effect<ReadonlyArray<MainToHostMessage>>
  readonly onNotify: (plugin: string, notification: PluginNotification) => void
  readonly onStartup: (event: StartupEvent) => void
  readonly onCaptureHtml: (request: HtmlCaptureRequest) => Effect.Effect<HtmlCaptureOutcome>
}): Effect.fn.Return<HostProcess, never, Scope.Scope> {
  const connectionRef = yield* SubscriptionRef.make<Option.Option<HostConnection>>(Option.none())
  const childRef = yield* Ref.make<Option.Option<UtilityProcess>>(Option.none())
  const stoppingRef = yield* Ref.make(false)
  const shutdownComplete = yield* Deferred.make<void>()

  const runOnce = Effect.scoped(
    Effect.gen(function* () {
      const child = yield* Effect.acquireRelease(
        Effect.sync(() =>
          utilityProcess.fork(options.hostEntry, [], {
            serviceName: 'dia-host',
            env: {
              ...process.env,
              ...(options.esbuildBinaryPath !== undefined
                ? { [ESBUILD_BINARY_PATH_ENV]: options.esbuildBinaryPath }
                : {})
            }
          })
        ),
        (live) => Effect.sync(() => live.kill())
      )
      yield* Ref.set(childRef, Option.some(child))
      options.onStartup(HostStarting.make({}))

      const exited = yield* Deferred.make<number>()
      child.on('exit', (code) => void Effect.runFork(Deferred.succeed(exited, code)))

      const services = yield* Effect.context<never>()
      const runScope = yield* Effect.scope
      const messages = yield* Queue.unbounded<HostToMainMessage>()
      const reply = (requestId: string, outcome: HtmlCaptureOutcome) =>
        Effect.sync(() =>
          child.postMessage(encodeToHost(HtmlCaptured.make({ requestId, outcome })))
        )
      const answerCapture = ({ requestId, request }: CaptureHtml) =>
        options.onCaptureHtml(request).pipe(
          Effect.flatMap((outcome) => reply(requestId, outcome)),
          Effect.catchCause((cause) =>
            Effect.logError('Could not send a capture to the Host', {
              requestId,
              cause: Cause.pretty(cause)
            }).pipe(
              Effect.andThen(
                reply(
                  requestId,
                  HtmlCaptureFailed.make({ reason: 'failed', message: Cause.pretty(cause) })
                )
              ),
              Effect.catchCause(() => Effect.void)
            )
          ),
          Effect.forkIn(runScope)
        )
      child.on('message', (raw) => {
        const decoded = decodeFromHost(raw)
        if (Result.isFailure(decoded)) {
          Effect.runForkWith(services)(
            Effect.logWarning('Dropped malformed message from the Host', {
              issue: String(decoded.failure).slice(0, 500)
            })
          )
          return
        }
        const message = decoded.success
        if (message._tag === 'Notify') {
          options.onNotify(message.plugin, message.notification)
          return
        }
        if (message._tag === 'StartupProgress') {
          options.onStartup(message.event)
          return
        }
        if (message._tag === 'CaptureHtml') {
          Effect.runForkWith(services)(answerCapture(message))
          return
        }
        Queue.offerUnsafe(messages, message)
      })

      const awaitMessage = <Tag extends HostToMainMessage['_tag']>(tag: Tag) =>
        Effect.gen(function* () {
          while (true) {
            const message = yield* Queue.take(messages)
            if (message._tag === tag) return message as Extract<HostToMainMessage, { _tag: Tag }>
          }
        })

      const handshake = Effect.gen(function* () {
        yield* awaitMessage('Booted')
        options.onStartup(HostStarted.make({}))
        child.postMessage(encodeToHost(options.init))
        options.onStartup(HostServicesStarting.make({}))
        const ready = yield* awaitMessage('Ready')
        options.onStartup(HostReadyReached.make({}))
        return ready
      }).pipe(Effect.timeout(READY_TIMEOUT))

      const ready = yield* handshake.pipe(Effect.option)
      if (Option.isNone(ready)) {
        yield* Effect.logError('Host did not become ready in time; killing it')
        child.kill()
        return yield* Deferred.await(exited)
      }

      yield* SubscriptionRef.set(
        connectionRef,
        Option.some({ port: ready.value.port, token: ready.value.token })
      )
      yield* Effect.logInfo('Host ready', { pid: child.pid, port: ready.value.port })
      for (const message of yield* options.readyMessages) child.postMessage(encodeToHost(message))

      const completion = yield* awaitMessage('ShutdownComplete').pipe(
        Effect.andThen(Deferred.succeed(shutdownComplete, undefined)),
        Effect.forkScoped
      )
      const code = yield* Deferred.await(exited)
      yield* Fiber.interrupt(completion)
      yield* SubscriptionRef.set(connectionRef, Option.none())
      return code
    })
  )

  const supervise = Effect.gen(function* () {
    while (!(yield* Ref.get(stoppingRef))) {
      const code = yield* runOnce
      yield* Ref.set(childRef, Option.none())
      if (yield* Ref.get(stoppingRef)) return
      yield* Effect.logError('Host exited unexpectedly; restarting', { code })
      yield* Effect.sleep(RESTART_DELAY)
    }
  })

  const restartWatcher = SubscriptionRef.changes(connectionRef).pipe(
    Stream.filter(Option.isSome),
    Stream.zipWithIndex,
    Stream.filter(([, index]) => index > 0),
    Stream.runForEach(() => options.onRestarted)
  )

  yield* Effect.forkScoped(supervise)
  yield* Effect.forkScoped(restartWatcher)

  const connection = SubscriptionRef.changes(connectionRef).pipe(
    Stream.filter(Option.isSome),
    Stream.take(1),
    Stream.runHead,
    Effect.map((head) => Option.getOrThrow(Option.flatten(head)))
  )

  const shutdown = Effect.gen(function* () {
    yield* Ref.set(stoppingRef, true)
    const child = yield* Ref.get(childRef)
    if (Option.isNone(child)) return
    yield* Effect.logInfo('Asking the Host to shut down')
    child.value.postMessage(encodeToHost(HostShutdown.make({})))
    const completedInTime = yield* Deferred.await(shutdownComplete).pipe(
      Effect.timeout(SHUTDOWN_TIMEOUT),
      Effect.as(true),
      Effect.catch(() =>
        Effect.logWarning('Host did not shut down in time; killing it').pipe(Effect.as(false))
      )
    )
    if (completedInTime) yield* Effect.logInfo('Host shut down cleanly')
    child.value.kill()
  })

  const send = (message: MainToHostMessage) =>
    Effect.map(Ref.get(childRef), (child) => {
      if (Option.isSome(child)) child.value.postMessage(encodeToHost(message))
    })

  return { connection, shutdown, send }
})
