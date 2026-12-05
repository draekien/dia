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

  it.each([
    ['a C comment', 'int a;\n/* note */'],
    ['a trailing slash', 'cp a dest/'],
    ['an empty comment', 'x = 1 #'],
    ['an HTML tag start', '<div>\n<']
  ])('keeps the last line of a fence that ends in %s', (_, code) => {
    expect(fenceMarks(code, undefined).code).toBe(code)
  })

  it('changes only the last line while a marker line streams in one character at a time', () => {
    const fence = 'const a = 1\nconst b = 2 // [!code ++]\nconst c = 3'
    const visible = Array.from(
      { length: fence.length + 1 },
      (_, end) => fenceMarks(fence.slice(0, end), undefined).code
    )

    const finishedLines = (code: string) => code.slice(0, code.lastIndexOf('\n') + 1)
    const rewritten = visible.filter(
      (code, index) => index > 0 && !code.startsWith(finishedLines(visible[index - 1] ?? ''))
    )
    expect(rewritten).toEqual([])
    expect(visible.at(-1)).toBe('const a = 1\nconst b = 2\nconst c = 3')
  })

  it('marks only the fence lines that exist when the range in braces runs past the last line', () => {
    expect(markEntries('a\nb', '{2-999999999}')).toEqual([[2, 'highlighted']])
  })
})
