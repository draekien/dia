import { assert, describe, it } from '@effect/vitest'
import { ActivitiesChanged, PluginStatusChanged } from '@shared/ipc/contract'
import { Effect, Fiber, Stream } from 'effect'
import { EventHub, EventHubLive } from './event-hub'

const loaded = PluginStatusChanged.make({ name: 'dia-example' })

const subscribeInBackground = (count: number) =>
  Effect.gen(function* () {
    const hub = yield* EventHub
    const fiber = yield* hub.events.pipe(
      Stream.take(count),
      Stream.runCollect,
      Effect.forkChild({ startImmediately: true })
    )
    yield* Effect.yieldNow
    return fiber
  })

describe('EventHub', () => {
  it.effect('delivers each published event to every subscriber, in order', () =>
    Effect.gen(function* () {
      const hub = yield* EventHub
      const first = yield* subscribeInBackground(2)
      const second = yield* subscribeInBackground(2)

      yield* hub.publish(loaded)
      yield* hub.publish(ActivitiesChanged.make({}))

      const expected = [loaded, ActivitiesChanged.make({})]
      assert.deepStrictEqual(yield* Fiber.join(first), expected)
      assert.deepStrictEqual(yield* Fiber.join(second), expected)
    }).pipe(Effect.provide(EventHubLive))
  )

  it.effect('does not replay an event published before the subscription', () =>
    Effect.gen(function* () {
      const hub = yield* EventHub
      yield* hub.publish(loaded)
      const subscriber = yield* subscribeInBackground(1)

      yield* hub.publish(ActivitiesChanged.make({}))

      assert.deepStrictEqual(yield* Fiber.join(subscriber), [ActivitiesChanged.make({})])
    }).pipe(Effect.provide(EventHubLive))
  )
})
