// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useElapsedClock } from './use-elapsed-clock'

const NOW = 1_800_000_000_000
const ONE_MINUTE = 60_000
const TICK = 1_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useElapsedClock', () => {
  it('counts a running turn from a start time in the past', () => {
    const { result } = renderHook(() => useElapsedClock(true, '', NOW - ONE_MINUTE))
    expect(result.current.elapsedMs).toBe(ONE_MINUTE)
  })

  it('keeps counting from that start time as the clock ticks', () => {
    const { result } = renderHook(() => useElapsedClock(true, '', NOW - ONE_MINUTE))
    act(() => vi.advanceTimersByTime(TICK))
    expect(result.current.elapsedMs).toBe(ONE_MINUTE + TICK)
  })

  it('counts a start time in the future as now', () => {
    const { result } = renderHook(() => useElapsedClock(true, '', NOW + ONE_MINUTE))
    expect(result.current.elapsedMs).toBe(0)
  })

  it('counts from the mount when no start time is given', () => {
    const { result } = renderHook(() => useElapsedClock(true, ''))
    act(() => vi.advanceTimersByTime(3 * TICK))
    expect(result.current.elapsedMs).toBe(3 * TICK)
  })

  it('reads 0 while the turn is not running, whatever the start time', () => {
    const { result } = renderHook(() => useElapsedClock(false, '', NOW - ONE_MINUTE))
    expect(result.current.elapsedMs).toBe(0)
  })

  it('counts idle time from the mount, not from the turn start', () => {
    const { result } = renderHook(() => useElapsedClock(true, '', NOW - ONE_MINUTE))
    act(() => vi.advanceTimersByTime(2 * TICK))
    expect(result.current.idleMs).toBe(2 * TICK)
  })
})
