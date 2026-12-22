import { assert, describe, it } from '@effect/vitest'
import { Effect, Random } from 'effect'
import { TestClock } from 'effect/testing'
import { generateWorktreeSlug } from './worktree-slug'

describe('generateWorktreeSlug', () => {
  it.effect('starts with the UTC date of the Clock and ends with eight hex characters', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 23, 23, 59, 59))

      const slug = yield* generateWorktreeSlug()

      assert.match(slug, /^261223-[0-9a-f]{8}$/)
    })
  )

  it.effect('is deterministic for a given Random seed', () =>
    Effect.gen(function* () {
      const first = yield* generateWorktreeSlug().pipe(Random.withSeed('seed-worktree'))
      const second = yield* generateWorktreeSlug().pipe(Random.withSeed('seed-worktree'))
      assert.strictEqual(first, second)
    })
  )

  it.effect('varies across different Random seeds', () =>
    Effect.gen(function* () {
      const slugs = yield* Effect.forEach([1, 2, 3, 4, 5, 6, 7, 8], (n) =>
        generateWorktreeSlug().pipe(Random.withSeed(`seed-${n}`))
      )
      assert.isAbove(new Set(slugs).size, 1)
    })
  )
})
