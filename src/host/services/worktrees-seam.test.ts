import { assert, describe, it } from '@effect/vitest'
import { type WorktreeInfo, WorktreeReleased } from '@shared/domain/pane'
import { Effect, Option } from 'effect'
import { type GitOps, WorktreesKey } from './worktrees-seam'

const info: WorktreeInfo = { path: '/wt/a', branch: 'dia/calm-fox', sourceRepo: '/repo' }

const providedGitOps: GitOps = {
  createWorktree: () => Effect.succeed(info),
  releaseWorktree: () => Effect.succeed(WorktreeReleased.make({})),
  reattachWorktree: () => Effect.succeed(info),
  findIncludedFiles: () => Effect.succeed(Option.none()),
  copyIncludedFiles: () => Effect.succeed([])
}

describe('WorktreesKey', () => {
  it('reads a value with every GitOps operation as provided', () => {
    assert.isTrue(WorktreesKey.is(providedGitOps))
  })

  const unavailableCases: ReadonlyArray<readonly [string, unknown]> = [
    ['the service has a non-function operation', { ...providedGitOps, createWorktree: 1 }],
    ['the service lacks reattachWorktree', { createWorktree: () => {}, releaseWorktree: () => {} }],
    [
      'the service lacks the include operations of an older worktrees plugin',
      {
        createWorktree: () => {},
        releaseWorktree: () => {},
        reattachWorktree: () => {}
      }
    ],
    ['the service is null', null]
  ]

  for (const [name, provided] of unavailableCases) {
    it(`reads as not provided when ${name}`, () => {
      assert.isFalse(WorktreesKey.is(provided))
    })
  }
})
