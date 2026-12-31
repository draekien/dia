import {
  type HtmlCapture,
  type HtmlCaptureOutcome,
  HtmlCaptureRequest
} from '@shared/domain/html-capture'
import type { PluginNotification } from '@shared/domain/notification'
import type { PluginStartupEvent } from '@shared/domain/startup'
import {
  CaptureHtml,
  type HostToMainMessage,
  Notify,
  StartupProgress
} from '@shared/ipc/host-process'
import { HtmlCaptureError } from '@shared/plugin/api'
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  PubSub,
  Ref,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'

const CAPTURE_TIMEOUT = Duration.seconds(60)
const CAPTURES_IN_FLIGHT = 2

/**
 * dia's window as the Host knows it. `attended` emits whether the user can see the window, the
 * current value first; it is `true` until main first reports. Call `setAttended` with each report
 * from main. `notify` asks main to show an OS notification for `plugin`. `notificationClicked`
 * emits the `id` of each of that plugin's notifications clicked while the stream runs; call
 * `clickNotification` with each `NotificationClicked` from main. `reportStartup` tells main about one
 * step of the plugin kernel's startup, so the window can show it. `captureHtml` asks main to
 * render and screenshot an HTML document, with the contract of `PluginWindow.captureHtml`; call
 * `settleCapture` with each `HtmlCaptured` answer from main. Provide it with
 * {@link makeAppWindowLive}.
 */
export class AppWindow extends Context.Service<
  AppWindow,
  {
    readonly attended: Stream.Stream<boolean>
    readonly setAttended: (attended: boolean) => Effect.Effect<void>
    readonly notify: (plugin: string, notification: PluginNotification) => Effect.Effect<void>
    readonly notificationClicked: (plugin: string) => Stream.Stream<string>
    readonly clickNotification: (plugin: string, id: string) => Effect.Effect<void>
    readonly reportStartup: (event: PluginStartupEvent) => Effect.Effect<void>
    readonly captureHtml: (
      request: HtmlCaptureRequest
    ) => Effect.Effect<HtmlCapture, HtmlCaptureError>
    readonly settleCapture: (requestId: string, outcome: HtmlCaptureOutcome) => Effect.Effect<void>
  }
>()('AppWindow') {}

const toCapture = (outcome: HtmlCaptureOutcome): Effect.Effect<HtmlCapture, HtmlCaptureError> =>
  outcome._tag === 'Succeeded'
    ? Effect.succeed(outcome.capture)
    : Effect.fail(new HtmlCaptureError({ reason: outcome.reason, message: outcome.message }))

/** Builds the live {@link AppWindow}. `post` sends one message to main. */
export const makeAppWindowLive = (post: (message: HostToMainMessage) => Effect.Effect<void>) =>
  Layer.effect(
    AppWindow,
    Effect.gen(function* () {
      const attendedRef = yield* SubscriptionRef.make(true)
      const clicks = yield* PubSub.unbounded<{ readonly plugin: string; readonly id: string }>()
      const nextRequestId = yield* Ref.make(0)
      const pending = new Map<string, Deferred.Deferred<HtmlCaptureOutcome>>()
      const inFlight = yield* Semaphore.make(CAPTURES_IN_FLIGHT)

      const askMain = Effect.fn('AppWindow.askMain')(function* (request: HtmlCaptureRequest) {
        const requestId = String(yield* Ref.getAndUpdate(nextRequestId, (n) => n + 1))
        const answer = yield* Deferred.make<HtmlCaptureOutcome>()
        pending.set(requestId, answer)
        yield* Effect.logDebug('Asking main to capture HTML', {
          requestId,
          width: request.width,
          htmlLength: request.html.length
        })
        yield* post(CaptureHtml.make({ requestId, request }))
        return yield* Deferred.await(answer).pipe(
          Effect.ensuring(Effect.sync(() => pending.delete(requestId)))
        )
      })

      const captureHtml = Effect.fn('AppWindow.captureHtml')(
        function* (request: HtmlCaptureRequest) {
          const decoded = yield* Schema.decodeUnknownEffect(HtmlCaptureRequest)(request).pipe(
            Effect.mapError(
              (error) => new HtmlCaptureError({ reason: 'invalid-request', message: error.message })
            )
          )
          const outcome = yield* inFlight
            .withPermits(1)(askMain(decoded))
            .pipe(
              Effect.timeoutOrElse({
                duration: CAPTURE_TIMEOUT,
                orElse: () =>
                  Effect.fail(
                    new HtmlCaptureError({
                      reason: 'timeout',
                      message: `No capture within ${Duration.format(CAPTURE_TIMEOUT)}`
                    })
                  )
              })
            )
          return yield* toCapture(outcome)
        },
        Effect.tapError((error) =>
          Effect.logWarning('HTML capture failed', { reason: error.reason, message: error.message })
        )
      )

      return {
        attended: SubscriptionRef.changes(attendedRef),
        setAttended: (attended) =>
          SubscriptionRef.set(attendedRef, attended).pipe(
            Effect.andThen(Effect.logDebug('Window attention changed', { attended }))
          ),
        notify: (plugin, notification) => post(Notify.make({ plugin, notification })),
        notificationClicked: (plugin) =>
          Stream.fromPubSub(clicks).pipe(
            Stream.filter((click) => click.plugin === plugin),
            Stream.map((click) => click.id)
          ),
        clickNotification: (plugin, id) =>
          Effect.logDebug('Notification clicked', { plugin, id }).pipe(
            Effect.andThen(PubSub.publish(clicks, { plugin, id })),
            Effect.asVoid
          ),
        reportStartup: (event) => post(StartupProgress.make({ event })),
        captureHtml,
        settleCapture: (requestId, outcome) =>
          Effect.suspend(() => {
            const answer = pending.get(requestId)
            if (answer === undefined) {
              return Effect.logDebug('Dropped a capture answer with no waiting caller', {
                requestId
              })
            }
            return Deferred.succeed(answer, outcome)
          })
      }
    })
  )
