import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { HtmlCaptureSucceeded } from '../domain/html-capture'
import { CaptureHtml, HostToMainMessage, HtmlCaptured, MainToHostMessage } from './host-process'

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

const captureHtml = CaptureHtml.make({
  requestId: '7',
  request: { html: '<p>hi</p>', width: 720, maxHeight: 4000 }
})

const htmlCaptured = HtmlCaptured.make({
  requestId: '7',
  outcome: HtmlCaptureSucceeded.make({
    capture: { png: PNG_SIGNATURE, contentHeight: 120, capturedHeight: 120, console: [] }
  })
})

const decodes = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown
): boolean => Result.isSuccess(Schema.decodeUnknownResult(schema)(value))

describe('HTML capture messages', () => {
  it('sends CaptureHtml only from the Host to main', () => {
    const encoded = Schema.encodeSync(HostToMainMessage)(captureHtml)

    expect([decodes(HostToMainMessage, encoded), decodes(MainToHostMessage, encoded)]).toEqual([
      true,
      false
    ])
  })

  it('sends HtmlCaptured only from main to the Host', () => {
    const encoded = Schema.encodeSync(MainToHostMessage)(htmlCaptured)

    expect([decodes(MainToHostMessage, encoded), decodes(HostToMainMessage, encoded)]).toEqual([
      true,
      false
    ])
  })

  it('keeps the PNG as the same bytes through encoding and structured clone', () => {
    const wire = structuredClone(Schema.encodeSync(MainToHostMessage)(htmlCaptured))

    const decoded = Schema.decodeUnknownSync(MainToHostMessage)(wire)

    expect(
      decoded._tag === 'HtmlCaptured' && decoded.outcome._tag === 'Succeeded'
        ? Array.from(decoded.outcome.capture.png)
        : undefined
    ).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  })
})
