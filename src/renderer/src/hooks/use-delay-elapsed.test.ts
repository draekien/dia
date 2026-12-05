// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { Duration } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDelayElapsed } from './use-delay-elapsed'

const DELAY_MS = 150

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useDelayElapsed', () => {
  it('is false until the delay has passed since mount', () => {
    const hook = renderHook(() => useDelayElapsed(Duration.millis(DELAY_MS)))

    act(() => vi.advanceTimersByTime(DELAY_MS - 1))

    expect(hook.result.current).toBe(false)
  })

  it('is true once the delay has passed since mount', () => {
    const hook = renderHook(() => useDelayElapsed(Duration.millis(DELAY_MS)))

    act(() => vi.advanceTimersByTime(DELAY_MS))

    expect(hook.result.current).toBe(true)
  })

  it('keeps counting from mount when a re-render passes an equal delay as a new value', () => {
    const hook = renderHook(() => useDelayElapsed(Duration.millis(DELAY_MS)))
    act(() => vi.advanceTimersByTime(DELAY_MS - 1))

    hook.rerender()
    act(() => vi.advanceTimersByTime(1))

    expect(hook.result.current).toBe(true)
  })

  it('leaves no timer running after unmount', () => {
    const hook = renderHook(() => useDelayElapsed(Duration.millis(DELAY_MS)))

    hook.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
