import type * as PaneEvents from '@dia-plugin/dia-run-events/events'
import {
  type WorktreeInfo,
  WorktreeReleased,
  type Worktrees
} from '@dia-plugin/dia-worktrees/worktrees'
import { assert, describe, it } from '@effect/vitest'

import { Effect, Option } from 'effect'
import { setUpWorktreeTab } from './tab-setup'

const paneId = '5b0c5a8e-4f0e-4f57-9d0b-0c6f6f3c2a11'

const worktree: WorktreeInfo = {
  path: '/wt/quiet-otter',
  branch: 'dia/quiet-otter',
  sourceRepo: '/a'
}

const gitOps: Worktrees = {
  createWorktree: () => Effect.die(new Error('createWorktree is not called by tab setup')),
  releaseWorktree: () => Effect.succeed(WorktreeReleased.make({})),
  reattachWorktree: () => Effect.die(new Error('reattachWorktree is not called by tab setup')),
  findIncludedFiles: () => Effect.succeed(Option.none()),
  copyIncludedFiles: () => Effect.succeed([])
}

describe('setUpWorktreeTab', () => {
  it.effect('fails the session step when the session start dies', () =>
    Effect.gen(function* () {
      const events: Array<PaneEvents.PaneEvent> = []
      const setup = yield* setUpWorktreeTab({
        paneId,
        sourceRepo: '/a',
        reattach: false,
        gitOps,
        acquire: Effect.succeed(worktree),
        emit: (event) => Effect.sync(() => void events.push(event))
      })

      yield* setup.startSession(Effect.die(new Error('backend crashed'))).pipe(Effect.exit)

      const last = events
        .flatMap((event) => (event._tag === 'PaneSetupProgress' ? [event.steps] : []))
        .at(-1)
      assert.deepStrictEqual(last?.at(-1), {
        _tag: 'SessionSetupStep',
        state: 'failed',
        error: 'The Claude Code session could not be started.'
      })
    }).pipe(Effect.scoped)
  )
})
