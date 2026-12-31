import type { PermissionMode } from '@dia-plugin/dia-agent-adapters/session'
import type { RunInfo, Runs } from '@dia-plugin/dia-runs/runs'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option, Ref, Stream, SubscriptionRef } from 'effect'
import { ProvidedRuns, RunsClient, RunsClientLive } from './runs-client'

const RUN = 'run-1'

const runsHolding = (mode: Ref.Ref<PermissionMode>) =>
  ({
    list: Effect.map(Ref.get(mode), (permissionMode) => [
      { runId: RUN, permissionMode } as unknown as RunInfo
    ]),
    changes: Stream.never,
    setPermissionMode: (_runId: string, next: PermissionMode) => Ref.set(mode, next)
  }) as unknown as Runs

const listedMode = (client: RunsClient['Service']) =>
  client.changes.pipe(
    Stream.runHead,
    Effect.map((first) =>
      Option.isSome(first) && first.value._tag === 'RunsListed'
        ? first.value.runs[0]?.permissionMode
        : undefined
    )
  )

const withClient = <A>(
  body: (
    client: RunsClient['Service'],
    provided: SubscriptionRef.SubscriptionRef<Option.Option<Runs>>,
    stored: Ref.Ref<PermissionMode>
  ) => Effect.Effect<A>
) =>
  Effect.gen(function* () {
    const provided = yield* SubscriptionRef.make<Option.Option<Runs>>(Option.none())
    const stored = yield* Ref.make<PermissionMode>('bypassPermissions')
    return yield* Effect.flatMap(RunsClient, (client) => body(client, provided, stored)).pipe(
      Effect.provide(RunsClientLive.pipe(Layer.provide(Layer.succeed(ProvidedRuns, provided))))
    )
  })

describe('RunsClient', () => {
  it.effect('lists the mode set while no run service was provided', () =>
    withClient((client, provided, stored) =>
      Effect.gen(function* () {
        yield* client.setPermissionMode(RUN, 'default')
        yield* SubscriptionRef.set(provided, Option.some(runsHolding(stored)))

        assert.strictEqual(yield* listedMode(client), 'default')
      })
    )
  )

  it.effect('keeps a mode set after the run service returned over the one set before', () =>
    withClient((client, provided, stored) =>
      Effect.gen(function* () {
        yield* client.setPermissionMode(RUN, 'default')
        yield* SubscriptionRef.set(provided, Option.some(runsHolding(stored)))
        yield* client.setPermissionMode(RUN, 'plan')

        assert.strictEqual(yield* listedMode(client), 'plan')
      })
    )
  )
})
