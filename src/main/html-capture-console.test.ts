import type { CapturedConsoleMessage } from '@shared/domain/html-capture'
import { describe, expect, it } from 'vitest'
import { clampCapturedHeight, keepConsoleMessage } from './html-capture-console'

const error = (message: string) => ({ level: 'error' as const, message, lineNumber: 3 })

describe('keepConsoleMessage', () => {
  it.each(['warning', 'error'] as const)('keeps a %s with its line', (level) => {
    expect(keepConsoleMessage([], { level, message: 'boom', lineNumber: 12 })).toEqual([
      { level, message: 'boom', line: 12 }
    ])
  })

  it.each(['info', 'debug'] as const)('drops an %s message', (level) => {
    expect(keepConsoleMessage([], { level, message: 'note', lineNumber: 1 })).toEqual([])
  })

  it('keeps messages oldest first', () => {
    const kept = keepConsoleMessage(keepConsoleMessage([], error('first')), error('second'))

    expect(kept.map((message) => message.message)).toEqual(['first', 'second'])
  })

  it('drops the 21st message', () => {
    const twenty: ReadonlyArray<CapturedConsoleMessage> = Array.from({ length: 20 }, (_, i) => ({
      level: 'error',
      message: `m${i}`,
      line: i
    }))

    expect(keepConsoleMessage(twenty, error('m20'))).toHaveLength(20)
  })

  it('cuts a message longer than 2,000 characters to 2,000', () => {
    const [kept] = keepConsoleMessage([], error('x'.repeat(2_001)))

    expect(kept?.message).toHaveLength(2_000)
  })
})

describe('clampCapturedHeight', () => {
  it.each([
    [6_000, 4_000, 4_000],
    [120, 4_000, 120],
    [0, 4_000, 1]
  ])('a %i px page with maxHeight %i is captured %i px tall', (content, max, expected) => {
    expect(clampCapturedHeight(content, max)).toBe(expected)
  })
})
