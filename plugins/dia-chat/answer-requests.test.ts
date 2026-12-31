// @vitest-environment jsdom
import { Deny, FreeformResponse } from '@dia-plugin/dia-agent-adapters/session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolvePermission, resolvePlanReview, resolveQuestion } from './answer-requests'

const RUN = '00000000-0000-4000-8000-000000000101'

const installBridge = () => {
  const callWhenServed = vi.fn(async () => ({ _tag: 'Success', value: null }))
  vi.stubGlobal('dia', { plugins: { callWhenServed } })
  return callWhenServed
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('answering a pending request', () => {
  it.each([
    {
      name: 'a permission request',
      answer: () => resolvePermission(RUN, 'prompt-1', Deny.make({ message: 'no' })),
      tag: 'ResolvePermission',
      payload: { response: { _tag: 'Deny', message: 'no' } }
    },
    {
      name: 'a clarifying question',
      answer: () =>
        resolveQuestion(
          RUN,
          'prompt-1',
          FreeformResponse.make({ questions: [], response: 'skip' })
        ),
      tag: 'ResolveQuestion',
      payload: { response: { _tag: 'FreeformResponse', questions: [], response: 'skip' } }
    },
    {
      name: 'a plan review',
      answer: () => resolvePlanReview(RUN, 'prompt-1', true),
      tag: 'ResolvePlanReview',
      payload: { approved: true }
    }
  ])('sends the answer to $name to dia-runs', async ({ answer, tag, payload }) => {
    const callWhenServed = installBridge()

    answer()

    await vi.waitFor(() =>
      expect(callWhenServed.mock.calls).toEqual([
        ['dia-runs', tag, { runId: RUN, requestId: 'prompt-1', ...payload }]
      ])
    )
  })
})
