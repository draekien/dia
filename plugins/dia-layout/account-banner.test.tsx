// @vitest-environment jsdom

import type { ParkCause } from '@dia-plugin/dia-agent-adapters/session'
import {
  NoActivity,
  type RunSummary,
  StatusNeedsInput,
  StatusParked
} from '@dia-plugin/dia-run-events/summaries'
import { RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, render, screen } from '@testing-library/react'
import { Atom } from 'effect/reactivity'
import { afterEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { AccountBanner } from './account-banner'

afterEach(cleanup)

const RESET_AT = 1_900_000_000_000

const limit = (resetsAt: number | null): ParkCause => ({ _tag: 'UsageLimit', resetsAt })

const summary = (paneId: string, fields: Partial<RunSummary>): RunSummary => ({
  paneId,
  status: StatusNeedsInput.make({ reason: 'x' }),
  activity: NoActivity.make({}),
  ...fields
})

const showBanner = async (summaries: ReadonlyArray<RunSummary>) => {
  const atom = Atom.make<ReadonlyMap<PaneId, RunSummary>>(
    new Map(summaries.map((one) => [one.paneId as PaneId, one] as const))
  )
  await startRendererRegistry({
    'dia-run-events': (ctx) => ctx.provide(RunSummariesUiKey, { summaries: atom })
  })
  render(<AccountBanner />)
  return screen.getByRole('status').textContent
}

describe('AccountBanner', () => {
  it('joins a reset limit and the waiting agents with a comma', async () => {
    const text = await showBanner([
      summary('a', { parked: limit(RESET_AT) }),
      summary('b', { parked: limit(RESET_AT) })
    ])

    expect(text).toBe('Usage limit has reset, 2 agents waitingResume all')
  })

  it('says in a second sentence when the user can resume the agents', async () => {
    const text = await showBanner([
      summary('a', {
        status: StatusParked.make({ until: RESET_AT, resumedBy: 'user' }),
        parked: limit(RESET_AT)
      })
    ])

    expect(text).toMatch(/^Usage limit reached\. You can resume 1 agent at \S/)
  })

  it('says in a second sentence when dia resumes the agents', async () => {
    const text = await showBanner([
      summary('a', {
        status: StatusParked.make({ until: RESET_AT, resumedBy: 'dia' }),
        parked: limit(RESET_AT)
      })
    ])

    expect(text).toMatch(/^Usage limit reached\. dia resumes 1 agent at \S/)
  })
})
