import { describe, expect, it } from 'vitest'
import { fenceMarks } from './fence-marks'

const markEntries = (code: string, meta?: string) => [...fenceMarks(code, meta).marks.entries()]

describe('fenceMarks', () => {
  it('marks the single line named in braces as highlighted', () => {
    expect(markEntries('a\nb\nc', '{2}')).toEqual([[2, 'highlighted']])
  })

  it('marks every line of a list and a range in braces as highlighted', () => {
    expect(markEntries('a\nb\nc\nd', '{1,3-4}')).toEqual([
      [1, 'highlighted'],
      [3, 'highlighted'],
      [4, 'highlighted']
    ])
  })

  it('marks nothing for a fence without meta', () => {
    expect(markEntries('a\nb')).toEqual([])
  })

  it.each([
    ['// [!code ++]', 'added'],
    ['// [!code --]', 'removed'],
    ['# [!code ++]', 'added'],
    ['<!-- [!code --] -->', 'removed']
  ])('marks a line ending in %s and removes the marker', (marker, mark) => {
    const result = fenceMarks(`first\nsecond ${marker}\nthird`, undefined)

    expect(result.code).toBe('first\nsecond\nthird')
    expect([...result.marks.entries()]).toEqual([[2, mark]])
  })

  it('marks and removes a complete marker on the last line', () => {
    const result = fenceMarks('first\nsecond // [!code ++]', undefined)

    expect(result.code).toBe('first\nsecond')
    expect(result.marks.get(2)).toBe('added')
  })

  it('keeps a comment that is not a marker', () => {
    expect(fenceMarks('x = 1 # a comment', undefined).code).toBe('x = 1 # a comment')
  })

  it('keeps an unfinished marker on a line that is not the last', () => {
    expect(fenceMarks('x // [!code\ny', undefined).code).toBe('x // [!code\ny')
  })

  it('returns visible code that only grows while a marker line streams in one character at a time', () => {
    const fence = 'const a = 1\nconst b = 2 // [!code ++]\nconst c = 3'
    const visible = Array.from(
      { length: fence.length + 1 },
      (_, end) => fenceMarks(fence.slice(0, end), undefined).code
    )

    const shrinks = visible.filter(
      (code, index) => index > 0 && !code.startsWith(visible[index - 1] ?? '')
    )
    expect(shrinks).toEqual([])
    expect(visible.at(-1)).toBe('const a = 1\nconst b = 2\nconst c = 3')
  })

  it('shows the start of a comment again once it can no longer become a marker', () => {
    expect(fenceMarks('x // [!cod', undefined).code).toBe('x')
    expect(fenceMarks('x // [!cods', undefined).code).toBe('x // [!cods')
  })
})
