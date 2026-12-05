import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { HtmlCaptureRequest } from './html-capture'

const accepts = (request: { html: string; width: number; maxHeight: number }): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(HtmlCaptureRequest)(request))

const valid = { html: '<p>hi</p>', width: 720, maxHeight: 4000 }

describe('HtmlCaptureRequest', () => {
  it.each([
    [319, false],
    [320, true],
    [1600, true],
    [1601, false]
  ])('width %i is accepted: %s', (width, expected) => {
    expect(accepts({ ...valid, width })).toBe(expected)
  })

  it.each([
    [0, false],
    [1, true],
    [10_000, true],
    [10_001, false]
  ])('maxHeight %i is accepted: %s', (maxHeight, expected) => {
    expect(accepts({ ...valid, maxHeight })).toBe(expected)
  })

  it.each([
    [512_000, true],
    [512_001, false]
  ])('html of %i characters is accepted: %s', (length, expected) => {
    expect(accepts({ ...valid, html: 'x'.repeat(length) })).toBe(expected)
  })

  it('rejects a fractional width', () => {
    expect(accepts({ ...valid, width: 720.5 })).toBe(false)
  })
})
