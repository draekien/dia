// @vitest-environment jsdom

import { TooltipProvider } from '@dia/renderer-plugin'
import type { CompactionFailure, ContextUsage } from '@dia-plugin/dia-agent-adapters/session'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextUsageView } from './context-card'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const usage: ContextUsage = { totalTokens: 176_000, maxTokens: 200_000 }

const show = ({
  reading = usage,
  failure = null,
  compacting = false,
  running = false
}: {
  reading?: ContextUsage | null
  failure?: CompactionFailure | null
  compacting?: boolean
  running?: boolean
}) => {
  const onCompact = vi.fn()
  render(
    <TooltipProvider>
      <ContextUsageView
        usage={reading}
        failure={failure}
        compacting={compacting}
        running={running}
        onCompact={onCompact}
      />
    </TooltipProvider>
  )
  return onCompact
}

const compactButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Compact conversation' })

describe('ContextUsageView', () => {
  it('shows the share used with the exact token counts on hover', () => {
    show({})
    expect(screen.getByText('88%').getAttribute('title')).toBe('176,000 of 200,000 tokens')
  })

  it('names the share and the rounded token counts on the meter', () => {
    show({})
    expect(screen.getByRole('meter').getAttribute('aria-valuetext')).toBe(
      '88% of context used, ~176k of ~200k tokens'
    )
  })

  it('puts the meter and Compact on one Context line', () => {
    show({})
    expect(screen.getAllByRole('term').map((label) => label.textContent)).toEqual(['Context'])
  })

  it('renders nothing before the first reading while no compaction has failed', () => {
    show({ reading: null })
    expect(document.body.firstElementChild?.childNodes).toHaveLength(0)
  })

  it('shows Compact and the failure before the first reading once a compaction has failed', () => {
    show({
      reading: null,
      failure: { reason: 'nothingToCompact', message: 'Not enough messages to compact.' }
    })
    expect(compactButton()).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Not enough messages to compact.')
  })

  it('sends a compaction when Compact conversation is clicked while idle', () => {
    const onCompact = show({})
    fireEvent.click(compactButton())
    expect(onCompact).toHaveBeenCalledOnce()
  })

  it('disables Compact while a turn runs, keeping it focusable for its tooltip', () => {
    const onCompact = show({ running: true })
    fireEvent.click(compactButton())
    expect(compactButton().getAttribute('aria-disabled')).toBe('true')
    expect(onCompact).not.toHaveBeenCalled()
  })

  it('marks Compact busy and ignores clicks while compaction runs', () => {
    const onCompact = show({ running: true, compacting: true })
    fireEvent.click(compactButton())
    expect([compactButton().getAttribute('aria-busy'), onCompact.mock.calls.length]).toEqual([
      'true',
      0
    ])
  })

  it('shows one spinner on Compact while compaction runs', () => {
    show({ running: true, compacting: true })
    expect(compactButton().querySelectorAll('[data-slot=spinner]')).toHaveLength(1)
  })

  it('marks Compact disabled to assistive tech while compaction runs', () => {
    show({ running: true, compacting: true })
    expect(compactButton().getAttribute('aria-disabled')).toBe('true')
  })

  it('ignores clicks on Compact while compacting even when no turn is reported running', () => {
    const onCompact = show({ running: false, compacting: true })
    fireEvent.click(compactButton())
    expect(onCompact).not.toHaveBeenCalled()
  })

  it('shows why the last compaction did not run', () => {
    show({ failure: { reason: 'nothingToCompact', message: 'Not enough messages to compact.' } })
    expect(screen.getByRole('status').textContent).toBe('Not enough messages to compact.')
  })
})
