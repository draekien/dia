import { assert, describe, it } from '@effect/vitest'
import { PaneAgentEvent, PaneEvent, PaneSignal } from './events'

describe('PaneSignal', () => {
  it('holds every pane event except the stored agent events', () => {
    const signals = new Set<unknown>(PaneSignal.members)
    const paneEvents = PaneEvent.members.filter(
      (member) => 'fields' in member && 'paneId' in member.fields
    )

    const uncovered = paneEvents
      .map((member, index) => ({ member, index }))
      .filter(({ member }) => member !== PaneAgentEvent && !signals.has(member))

    assert.deepStrictEqual(
      uncovered.map(({ index }) => index),
      []
    )
    assert.strictEqual(paneEvents.length, PaneSignal.members.length + 1)
  })
})
