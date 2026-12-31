import { describe, expect, it } from 'vitest'
import { formatElapsed } from './elapsed'

describe('formatElapsed', () => {
  it('renders sub-minute durations as whole seconds', () => {
    expect(formatElapsed(5_000)).toBe('5s')
    expect(formatElapsed(12_000)).toBe('12s')
    expect(formatElapsed(59_000)).toBe('59s')
  })

  it('renders a minute or more as minutes and seconds, so it does not read as a clock time', () => {
    expect(formatElapsed(60_000)).toBe('1m 0s')
    expect(formatElapsed(65_000)).toBe('1m 5s')
    expect(formatElapsed(600_000)).toBe('10m 0s')
  })

  it('floors partial seconds rather than rounding up', () => {
    expect(formatElapsed(12_999)).toBe('12s')
  })
})
