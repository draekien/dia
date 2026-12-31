import { assert, describe, it } from '@effect/vitest'
import {
  type HtmlCapture,
  HtmlCaptureFailed,
  HtmlCaptureSucceeded
} from '@shared/domain/html-capture'
import {
  type CaptureHtml,
  type HostToMainMessage,
  MainToHostMessage,
  NotificationClicked
} from '@shared/ipc/host-process'
import { Duration, Effect, Exit, Fiber, Schema, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { AppWindow, makeAppWindowLive } from './app-window'

const harness = () => {
  const posted: Array<HostToMainMessage> = []
  const layer = makeAppWindowLive((message) => Effect.sync(() => void posted.push(message)))
  return { posted, layer }
}

describe('AppWindow', () => {
  it.effect('reports the window as attended until main reports otherwise', () =>
    Effect.gen(function* () {
      const { layer } = harness()

      const attended = yield* Effect.gen(function* () {
        const window = yield* AppWindow
        const collected = yield* window.attended.pipe(
          Stream.take(3),
          Stream.runCollect,
          Effect.forkScoped({ startImmediately: true })
        )
        yield* window.setAttended(false)
        yield* window.setAttended(true)
        return yield* Fiber.join(collected)
      }).pipe(Effect.scoped, Effect.provide(layer))

      assert.deepStrictEqual(attended, [true, false, true])
    })
  )

  it.effect('asks main to show each notification under the sending plugin', () =>
    Effect.gen(function* () {
      const { posted, layer } = harness()
      const notification = { id: 'first', title: 'otter in dia', body: 'Failed: boom' }

      yield* Effect.flatMap(AppWindow, (window) => window.notify('mine', notification)).pipe(
        Effect.provide(layer)
      )

      assert.deepStrictEqual(posted, [{ _tag: 'Notify', plugin: 'mine', notification }])
    })
  )

  describe('notification clicks', () => {
    const collect = (window: AppWindow['Service'], plugin: string) =>
      window
        .notificationClicked(plugin)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped({ startImmediately: true }))

    it.effect('reach only the plugin that sent the notification', () =>
      Effect.gen(function* () {
        const { layer } = harness()

        const received = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const mine = yield* collect(window, 'mine')
          const other = yield* collect(window, 'other')
          yield* window.clickNotification('mine', 'first')
          yield* window.clickNotification('other', 'second')
          return [yield* Fiber.join(mine), yield* Fiber.join(other)]
        }).pipe(Effect.scoped, Effect.provide(layer))

        assert.deepStrictEqual(received, [['first'], ['second']])
      })
    )

    it.effect('are not replayed to a late subscriber', () =>
      Effect.gen(function* () {
        const { layer } = harness()

        const received = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          yield* window.clickNotification('mine', 'before')
          const late = yield* collect(window, 'mine')
          yield* window.clickNotification('mine', 'after')
          return yield* Fiber.join(late)
        }).pipe(Effect.scoped, Effect.provide(layer))

        assert.deepStrictEqual(received, ['after'])
      })
    )

    it.effect('are decoded and routed by a Host that did not send the notification', () =>
      Effect.gen(function* () {
        const { layer } = harness()
        const posted = structuredClone(
          Schema.encodeSync(MainToHostMessage)(
            NotificationClicked.make({ plugin: 'mine', id: 'first' })
          )
        )

        const received = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const clicks = yield* collect(window, 'mine')
          const message = yield* Schema.decodeUnknownEffect(MainToHostMessage)(posted)
          if (message._tag === 'NotificationClicked') {
            yield* window.clickNotification(message.plugin, message.id)
          }
          return yield* Fiber.join(clicks)
        }).pipe(Effect.scoped, Effect.provide(layer))

        assert.deepStrictEqual(received, ['first'])
      })
    )
  })

  describe('captureHtml', () => {
    const request = { html: '<p>hi</p>', width: 720, maxHeight: 4000 }
    const capture: HtmlCapture = {
      png: Uint8Array.of(1, 2, 3),
      contentHeight: 40,
      capturedHeight: 40,
      console: []
    }
    const captureRequests = (posted: ReadonlyArray<HostToMainMessage>) =>
      posted.filter((message): message is CaptureHtml => message._tag === 'CaptureHtml')
    const isRunning = <A, E>(fiber: Fiber.Fiber<A, E>): boolean => fiber.pollUnsafe() === undefined

    it.effect('asks main once and returns the capture main answers for its request', () =>
      Effect.gen(function* () {
        const { posted, layer } = harness()

        const result = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const call = yield* Effect.forkChild(window.captureHtml(request), {
            startImmediately: true
          })
          const [asked] = captureRequests(posted)
          yield* window.settleCapture(asked.requestId, HtmlCaptureSucceeded.make({ capture }))
          return yield* Fiber.join(call)
        }).pipe(Effect.provide(layer))

        assert.deepStrictEqual(
          { asked: captureRequests(posted).map((message) => message.request), result },
          { asked: [request], result: capture }
        )
      })
    )

    it.effect('fails with the reason main reports', () =>
      Effect.gen(function* () {
        const { posted, layer } = harness()

        const error = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const call = yield* Effect.forkChild(Effect.flip(window.captureHtml(request)), {
            startImmediately: true
          })
          const [asked] = captureRequests(posted)
          yield* window.settleCapture(
            asked.requestId,
            HtmlCaptureFailed.make({ reason: 'crashed', message: 'oom' })
          )
          return yield* Fiber.join(call)
        }).pipe(Effect.provide(layer))

        assert.strictEqual(error.reason, 'crashed')
      })
    )

    it.effect('rejects an out-of-range request without asking main', () =>
      Effect.gen(function* () {
        const { posted, layer } = harness()

        const error = yield* Effect.flatMap(AppWindow, (window) =>
          Effect.flip(window.captureHtml({ ...request, width: 100 }))
        ).pipe(Effect.provide(layer))

        assert.deepStrictEqual(
          { reason: error.reason, posted },
          { reason: 'invalid-request', posted: [] }
        )
      })
    )

    it.effect('keeps waiting when main answers another request', () =>
      Effect.gen(function* () {
        const { posted, layer } = harness()

        const running = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const call = yield* Effect.forkChild(window.captureHtml(request), {
            startImmediately: true
          })
          const [asked] = captureRequests(posted)
          yield* window.settleCapture(
            `${asked.requestId}-other`,
            HtmlCaptureSucceeded.make({ capture })
          )
          yield* Effect.yieldNow
          return isRunning(call)
        }).pipe(Effect.provide(layer))

        assert.isTrue(running)
      })
    )

    it.effect('fails with timeout when main has not answered 60 seconds after the call', () =>
      Effect.gen(function* () {
        const { layer } = harness()

        const outcome = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const call = yield* Effect.forkChild(Effect.flip(window.captureHtml(request)), {
            startImmediately: true
          })
          yield* TestClock.adjust(Duration.seconds(59))
          const runningAt59 = isRunning(call)
          yield* TestClock.adjust(Duration.seconds(1))
          return { runningAt59, reason: (yield* Fiber.join(call)).reason }
        }).pipe(Effect.provide(layer))

        assert.deepStrictEqual(outcome, { runningAt59: true, reason: 'timeout' })
      })
    )

    it.effect(
      'asks main for a third request only after one of two pending requests is answered',
      () =>
        Effect.gen(function* () {
          const { posted, layer } = harness()

          const askedCounts = yield* Effect.gen(function* () {
            const window = yield* AppWindow
            for (let i = 0; i < 3; i++) {
              yield* Effect.forkChild(window.captureHtml(request), { startImmediately: true })
            }
            const beforeAnswer = captureRequests(posted).length
            const [first] = captureRequests(posted)
            yield* window.settleCapture(first.requestId, HtmlCaptureSucceeded.make({ capture }))
            yield* Effect.yieldNow
            return [beforeAnswer, captureRequests(posted).length]
          }).pipe(Effect.provide(layer))

          assert.deepStrictEqual(askedCounts, [2, 3])
        })
    )

    it.effect(
      'counts the 60 seconds of a queued request from its call, not from when main is asked',
      () =>
        Effect.gen(function* () {
          const { layer } = harness()

          const outcome = yield* Effect.gen(function* () {
            const window = yield* AppWindow
            yield* Effect.forkChild(window.captureHtml(request), { startImmediately: true })
            yield* Effect.forkChild(window.captureHtml(request), { startImmediately: true })
            yield* TestClock.adjust(Duration.seconds(30))
            const queued = yield* Effect.forkChild(Effect.flip(window.captureHtml(request)), {
              startImmediately: true
            })
            yield* TestClock.adjust(Duration.seconds(59))
            const runningAt89 = isRunning(queued)
            yield* TestClock.adjust(Duration.seconds(1))
            return { runningAt89, reason: (yield* Fiber.join(queued)).reason }
          }).pipe(Effect.provide(layer))

          assert.deepStrictEqual(outcome, { runningAt89: true, reason: 'timeout' })
        })
    )

    it.effect('drops an answer that arrives after its caller was interrupted', () =>
      Effect.gen(function* () {
        const { posted, layer } = harness()

        const exit = yield* Effect.gen(function* () {
          const window = yield* AppWindow
          const call = yield* Effect.forkChild(window.captureHtml(request), {
            startImmediately: true
          })
          const [asked] = captureRequests(posted)
          yield* Fiber.interrupt(call)
          return yield* Effect.exit(
            window.settleCapture(asked.requestId, HtmlCaptureSucceeded.make({ capture }))
          )
        }).pipe(Effect.provide(layer))

        assert.isTrue(Exit.isSuccess(exit))
      })
    )
  })
})
