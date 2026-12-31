import { type HostPluginContext, PluginCallAttempt } from '@dia/plugin'
import { assert, describe, it } from '@effect/vitest'
import { Deferred, Effect, Fiber, Ref } from 'effect'
import { type MetaRepo, MetaRepoPushed, MetaRepoState } from './contract'
import { serveMetaRepoCalls } from './serve-calls'

type Handler = (payload: unknown, call: PluginCallAttempt) => Effect.Effect<unknown>

const attempt = (id: string, resent = false) => PluginCallAttempt.make({ id, resent })

const PUSHED = MetaRepoPushed.make({
  branch: 'main',
  remoteUrl: 'git@github.com:me/meta.git',
  commitCount: 2
})

const STATE = MetaRepoState.make({ remoteUrl: null, branch: 'main' })

const start = Effect.fnUntraced(function* (overrides: Partial<MetaRepo> = {}) {
  const pushes = yield* Ref.make(0)
  const release = yield* Deferred.make<void>()
  const served = new Map<string, Handler>()
  const ctx = {
    serve: (rpc: { readonly _tag: string }, handler: Handler) => {
      served.set(rpc._tag, handler)
      return Effect.void
    }
  } as unknown as HostPluginContext
  yield* serveMetaRepoCalls(ctx, {
    state: Effect.succeed(STATE),
    setRemote: (url) => Effect.succeed(MetaRepoState.make({ remoteUrl: url, branch: 'main' })),
    push: Ref.update(pushes, (n) => n + 1).pipe(
      Effect.andThen(Deferred.await(release)),
      Effect.as(PUSHED)
    ),
    ...overrides
  })
  const call = (tag: string, payload: unknown, id = 'call-1') =>
    served.get(tag)?.(payload, attempt(id)) ?? Effect.die(`${tag} is not served`)
  return { call, pushes, release }
})

describe('the meta repo calls', () => {
  it.effect('reads the state of the meta repo', () =>
    Effect.gen(function* () {
      const { call } = yield* start()

      assert.deepStrictEqual(yield* call('GetMetaRepo', {}), STATE)
    })
  )

  it.effect('sets the remote to the URL sent', () =>
    Effect.gen(function* () {
      const { call } = yield* start()

      const state = yield* call('SetMetaRemote', { url: 'git@example.com:meta.git' })

      assert.deepStrictEqual(
        state,
        MetaRepoState.make({ remoteUrl: 'git@example.com:meta.git', branch: 'main' })
      )
    })
  )

  it.effect('pushes once for a call resent while the first push runs and after it ends', () =>
    Effect.gen(function* () {
      const { call, pushes, release } = yield* start()
      const first = yield* call('PushMetaRepo', {}).pipe(
        Effect.forkChild({ startImmediately: true })
      )
      const overlapping = yield* call('PushMetaRepo', {}).pipe(
        Effect.forkChild({ startImmediately: true })
      )
      yield* Deferred.succeed(release, undefined)

      assert.deepStrictEqual(yield* Fiber.join(first), PUSHED)
      assert.deepStrictEqual(yield* Fiber.join(overlapping), PUSHED)
      assert.deepStrictEqual(yield* call('PushMetaRepo', {}), PUSHED)
      assert.strictEqual(yield* Ref.get(pushes), 1)
    })
  )

  it.effect('pushes again for a new call', () =>
    Effect.gen(function* () {
      const { call, pushes, release } = yield* start()
      yield* Deferred.succeed(release, undefined)

      yield* call('PushMetaRepo', {}, 'call-1')
      yield* call('PushMetaRepo', {}, 'call-2')

      assert.strictEqual(yield* Ref.get(pushes), 2)
    })
  )

  it.effect('reports a push that dies as a failed call', () =>
    Effect.gen(function* () {
      const { call } = yield* start({ push: Effect.die('boom') })

      assert.deepStrictEqual(yield* call('PushMetaRepo', {}), {
        _tag: 'MetaRepoFailed',
        message: 'The meta repo call failed unexpectedly.'
      })
    })
  )
})
