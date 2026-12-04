import { Schema } from 'effect'

/**
 * A request to render an HTML document and screenshot it. `html` is a complete document of at
 * most 512,000 characters; `width` is the viewport width in CSS pixels, 320 to 1600; `maxHeight`
 * caps the captured height in CSS pixels, 1 to 10,000.
 */
export const HtmlCaptureRequest = Schema.Struct({
  html: Schema.String.check(Schema.isMaxLength(512_000)),
  width: Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1600 })),
  maxHeight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
})
export type HtmlCaptureRequest = typeof HtmlCaptureRequest.Type

/**
 * A warning or error the page wrote to its console, or an uncaught error, with the `line` it came
 * from. `message` is at most 2,000 characters; a longer message is cut to that length.
 */
export const CapturedConsoleMessage = Schema.Struct({
  level: Schema.Literals(['warning', 'error']),
  message: Schema.String.check(Schema.isMaxLength(2_000)),
  line: Schema.Int
})
export type CapturedConsoleMessage = typeof CapturedConsoleMessage.Type

/**
 * A rendered page. `png` is the request's `width` × `capturedHeight` pixels; `contentHeight` is
 * the page's full height in CSS pixels, which exceeds `capturedHeight` when the page was cut at
 * the request's `maxHeight`; `console` holds at most 20 messages, oldest first.
 */
export const HtmlCapture = Schema.Struct({
  png: Schema.Uint8Array,
  contentHeight: Schema.Int,
  capturedHeight: Schema.Int,
  console: Schema.Array(CapturedConsoleMessage)
})
export type HtmlCapture = typeof HtmlCapture.Type

/**
 * Why a capture produced no PNG. `invalid-request`: a request field is out of range. `timeout`:
 * the capture did not finish in time, and may succeed on a retry. `crashed`: the page's renderer
 * crashed. `load-failed`: the page did not load. `failed`: any other failure, such as an empty
 * image. Only `timeout` is worth retrying.
 */
export const HtmlCaptureFailureReason = Schema.Literals([
  'invalid-request',
  'timeout',
  'crashed',
  'load-failed',
  'failed'
])
export type HtmlCaptureFailureReason = typeof HtmlCaptureFailureReason.Type

/** Outcome of a capture that produced a PNG. */
export const HtmlCaptureSucceeded = Schema.TaggedStruct('Succeeded', { capture: HtmlCapture })
export type HtmlCaptureSucceeded = typeof HtmlCaptureSucceeded.Type

/** Outcome of a capture that produced no PNG: its `reason`, and a `message` for logs. */
export const HtmlCaptureFailed = Schema.TaggedStruct('Failed', {
  reason: HtmlCaptureFailureReason,
  message: Schema.String
})
export type HtmlCaptureFailed = typeof HtmlCaptureFailed.Type

/** Either outcome of a capture. Branch on `_tag`. */
export const HtmlCaptureOutcome = Schema.Union([HtmlCaptureSucceeded, HtmlCaptureFailed])
export type HtmlCaptureOutcome = typeof HtmlCaptureOutcome.Type
