import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import type { PathsMoved } from '@shared/plugin/paths-moved'
import { Effect, FileSystem, Layer, type Scope } from 'effect'
import { makeHostDatabaseLive } from './database'
import { PathMoves, PathMovesLive } from './path-moves'
import { recordProfileMove } from './profile-move'

const withPathMoves = <A, E>(body: Effect.Effect<A, E, PathMoves | Scope.Scope>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const userData = yield* fs.makeTempDirectoryScoped()
    return yield* body.pipe(
      Effect.provide(Layer.provide(PathMovesLive, makeHostDatabaseLive(userData)))
    )
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const move = { from: 'C:\\Roaming\\dia-dev', to: 'C:\\Roaming\\dia\\dev' }

const subscribedOwner = Effect.gen(function* () {
  const received: Array<PathsMoved> = []
  yield* (yield* PathMoves).subscribe('workspace', (moved) =>
    Effect.sync(() => void received.push(moved))
  )
  return received
})

describe('recordProfileMove', () => {
  it.effect('gives the profile move to every path owner', () =>
    withPathMoves(
      Effect.gen(function* () {
        const received = yield* subscribedOwner

        yield* recordProfileMove(move)

        assert.deepStrictEqual(received, [move])
      })
    )
  )

  it.effect('records the profile move only once across starts', () =>
    withPathMoves(
      Effect.gen(function* () {
        const received = yield* subscribedOwner

        yield* recordProfileMove(move)
        yield* recordProfileMove(move)

        assert.deepStrictEqual(received, [move])
      })
    )
  )

  it.effect('records nothing when there is no move, so a later move is still recorded', () =>
    withPathMoves(
      Effect.gen(function* () {
        const received = yield* subscribedOwner

        yield* recordProfileMove(null)
        yield* recordProfileMove(move)

        assert.deepStrictEqual(received, [move])
      })
    )
  )
})
