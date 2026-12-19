// @vitest-environment jsdom

import { NoPlanLimits, PlanLimits } from '@dia-plugin/dia-agent-adapters/plan-usage'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DateTime } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlanLimitsView } from './plan-limits-card'

afterEach(cleanup)

const NOW = DateTime.makeUnsafe('2026-12-09T03:00:00Z')

const limits = (fields: Partial<Omit<PlanLimits, '_tag'>> = {}) =>
  PlanLimits.make({
    session: { usedPercent: 41, resetsAt: null },
    weekly: { usedPercent: 72, resetsAt: null },
    models: [{ model: 'Fable', usedPercent: 0, resetsAt: null }],
    readAt: NOW,
    refreshing: false,
    ...fields
  })

const meterValues = () =>
  screen
    .getAllByRole('meter')
    .map((meter) => [meter.getAttribute('aria-label'), meter.getAttribute('aria-valuenow')])

describe('PlanLimitsView', () => {
  it('shows the session, weekly and each per-model weekly window in that order', () => {
    render(
      <PlanLimitsView usage={limits()} nowMs={DateTime.toEpochMillis(NOW)} onRefresh={() => {}} />
    )

    expect(meterValues()).toEqual([
      ['Session', '41'],
      ['Weekly', '72'],
      ['Weekly, Fable', '0']
    ])
  })

  it('leaves out a window the reading does not have', () => {
    render(
      <PlanLimitsView
        usage={limits({ session: null, models: [] })}
        nowMs={DateTime.toEpochMillis(NOW)}
        onRefresh={() => {}}
      />
    )

    expect(meterValues()).toEqual([['Weekly', '72']])
  })

  it('renders nothing when the adapter has no plan limits', () => {
    const { container } = render(
      <PlanLimitsView
        usage={NoPlanLimits.make({})}
        nowMs={DateTime.toEpochMillis(NOW)}
        onRefresh={() => {}}
      />
    )

    expect(container.innerHTML).toBe('')
  })

  it('names on the meter when a window resets, only when the reading says so', () => {
    render(
      <PlanLimitsView
        usage={limits({
          session: { usedPercent: 41, resetsAt: DateTime.makeUnsafe('2026-12-09T05:30:00Z') },
          models: []
        })}
        nowMs={DateTime.toEpochMillis(NOW)}
        onRefresh={() => {}}
      />
    )

    expect(
      screen
        .getAllByRole('meter')
        .map((meter) => /, Resets /.test(meter.getAttribute('aria-valuetext') ?? ''))
    ).toEqual([true, false])
  })

  it('calls onRefresh when the refresh button is pressed', () => {
    const onRefresh = vi.fn()
    render(
      <PlanLimitsView usage={limits()} nowMs={DateTime.toEpochMillis(NOW)} onRefresh={onRefresh} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Refresh plan limits' }))

    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('disables the refresh button while a read runs', () => {
    render(
      <PlanLimitsView
        usage={limits({ refreshing: true })}
        nowMs={DateTime.toEpochMillis(NOW)}
        onRefresh={() => {}}
      />
    )

    expect(screen.getByRole('button', { name: 'Refresh plan limits' })).toHaveProperty(
      'disabled',
      true
    )
  })
})
