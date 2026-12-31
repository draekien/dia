import {
  type WorktreeInfo,
  WorktreeReleased,
  type Worktrees
} from '@dia-plugin/dia-worktrees/worktrees'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Exit, Option, Scope } from 'effect'
import { makeProvidedWorktrees } from './provided-worktrees'

const info: WorktreeInfo = { path: '/wt/a', branch: 'dia/calm-fox', sourceRepo: '/repo' }

const gitOps: Worktrees = {
  createWorktree: () => Effect.succeed(info),
  releaseWorktree: () => Effect.succeed(WorktreeReleased.make({})),
  reattachWorktree: () => Effect.succeed(info),
  findIncludedFiles: () => Effect.succeed(Option.none()),
  copyIncludedFiles: () => Effect.succeed([])
}

describe('makeProvidedWorktrees', () => {
  it.effect('runs f with the Worktrees the plugin provides', () =>
    Effect.gen(function* () {
      const worktrees = yield* makeProvidedWorktrees
      yield* worktrees.provide({ worktrees: gitOps })

      const result = yield* worktrees.use((provided) => Effect.succeed(provided))

      assert.strictEqual(Option.getOrThrow(result), gitOps)
    })
  )

  it.effect('returns none without running f once the Worktrees are withdrawn', () =>
    Effect.gen(function* () {
      const worktrees = yield* makeProvidedWorktrees
      const provider = yield* Scope.make()
      yield* worktrees.provide({ worktrees: gitOps }).pipe(Scope.provide(provider))
      yield* Scope.close(provider, Exit.void)
      let calls = 0

      const result = yield* worktrees.use(() => Effect.sync(() => ++calls))

      assert.deepStrictEqual([result, calls], [Option.none(), 0])
    })
  )
})
