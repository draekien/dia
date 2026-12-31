import type { HostEvent } from '@shared/ipc/contract'
import { Context, Effect, Layer, PubSub, Stream } from 'effect'

/**
 * Fan-out of the Host's platform events to every connected client and plugin. Call `publish` for
 * each event the Host produces; consume `events` once per subscriber.
 */
export class EventHub extends Context.Service<
  EventHub,
  {
    /** Delivers `event` to every live subscriber. */
    readonly publish: (event: HostEvent) => Effect.Effect<void>
    /**
     * Every event published after the stream is subscribed. No event is stored or replayed, so a
     * subscriber reads the current state again after a gap.
     */
    readonly events: Stream.Stream<HostEvent>
  }
>()('EventHub') {}

/** The live {@link EventHub} layer. */
export const EventHubLive = Layer.effect(
  EventHub,
  Effect.gen(function* () {
    const pubsub = yield* PubSub.unbounded<HostEvent>()
    yield* Effect.logDebug('Delivering platform events')
    return EventHub.of({
      publish: (event) => Effect.asVoid(PubSub.publish(pubsub, event)),
      events: Stream.fromPubSub(pubsub)
    })
  })
)
