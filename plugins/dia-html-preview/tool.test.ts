import { type HtmlCapture, HtmlCaptureError, type HtmlCaptureRequest } from '@dia/plugin'
import { type ToolScope, toolImage } from '@dia-plugin/dia-tools/tool'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Ref, Schema } from 'effect'
import { previewDocument } from './document'
import { HtmlPreviewInput, PREVIEW_HTML_MAX } from './input'
import { htmlPreviewTool } from './tool'

const RUN_SCOPE: ToolScope = { runId: 'run-1', labels: [], context: undefined }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const TABLE = '<table><tr><td>42</td></tr></table>'

const capture = (overrides: Partial<HtmlCapture> = {}): HtmlCapture => ({
  png: PNG,
  contentHeight: 612,
  capturedHeight: 612,
  console: [],
  ...overrides
})

const recordingWindow = (answer: Effect.Effect<HtmlCapture, HtmlCaptureError>) =>
  Effect.gen(function* () {
    const requests = yield* Ref.make<ReadonlyArray<HtmlCaptureRequest>>([])
    const tool = htmlPreviewTool({
      captureHtml: (request) =>
        Ref.update(requests, (all) => [...all, request]).pipe(Effect.andThen(answer))
    })
    return { tool, requests: Ref.get(requests) }
  })

describe('html_preview', () => {
  it.effect('returns a summary and the screenshot as a PNG image block', () =>
    Effect.gen(function* () {
      const { tool } = yield* recordingWindow(Effect.succeed(capture()))
      const result = yield* tool.run({ title: 'Totals', html: TABLE }, RUN_SCOPE)
      assert.deepStrictEqual(result, {
        content: [
          {
            type: 'text',
            text: 'Showed "Totals" to the user. Screenshot: 720×612 px of 612 px content.'
          },
          toolImage(PNG, 'image/png')
        ],
        isError: false
      })
    })
  )

  it.effect(
    'captures the preview document at 720 px wide and at most 4000 px tall by default',
    () =>
      Effect.gen(function* () {
        const { tool, requests } = yield* recordingWindow(Effect.succeed(capture()))
        yield* tool.run({ title: 'Totals', html: TABLE }, RUN_SCOPE)
        assert.deepStrictEqual(yield* requests, [
          { html: previewDocument(TABLE), width: 720, maxHeight: 4000 }
        ])
      })
  )

  it.effect('captures at the screenshotWidth the agent passes', () =>
    Effect.gen(function* () {
      const { tool, requests } = yield* recordingWindow(Effect.succeed(capture()))
      yield* tool.run({ title: 'Totals', html: TABLE, screenshotWidth: 1200 }, RUN_SCOPE)
      assert.strictEqual((yield* requests)[0]?.width, 1200)
    })
  )

  it.effect('says where a capture taller than 4000 px was cut', () =>
    Effect.gen(function* () {
      const { tool } = yield* recordingWindow(
        Effect.succeed(capture({ contentHeight: 6000, capturedHeight: 4000 }))
      )
      const result = yield* tool.run({ title: 'Log', html: TABLE }, RUN_SCOPE)
      assert.deepStrictEqual(result.content[0], {
        type: 'text',
        text: 'Showed "Log" to the user. Screenshot: 720×4000 px of 6000 px content (cut at 4000 px).'
      })
    })
  )

  it.effect('lists the console warnings and errors under the summary', () =>
    Effect.gen(function* () {
      const { tool } = yield* recordingWindow(
        Effect.succeed(
          capture({
            console: [
              { level: 'error', line: 3, message: 'Uncaught ReferenceError: draw is not defined' },
              { level: 'warning', line: 9, message: 'slow frame' }
            ]
          })
        )
      )
      const result = yield* tool.run({ title: 'Chart', html: TABLE }, RUN_SCOPE)
      assert.deepStrictEqual(result.content[0], {
        type: 'text',
        text: [
          'Showed "Chart" to the user. Screenshot: 720×612 px of 612 px content.',
          'Console (2):',
          'error line 3: Uncaught ReferenceError: draw is not defined',
          'warning line 9: slow frame'
        ].join('\n')
      })
    })
  )

  it.effect('reports a failed capture as one text block without failing the call', () =>
    Effect.gen(function* () {
      const { tool } = yield* recordingWindow(
        Effect.fail(new HtmlCaptureError({ reason: 'crashed', message: 'render process gone' }))
      )
      const result = yield* tool.run({ title: 'Chart', html: TABLE }, RUN_SCOPE)
      assert.deepStrictEqual(result, {
        content: [
          {
            type: 'text',
            text: 'Showed "Chart" to the user, but no screenshot was taken (crashed): render process gone'
          }
        ],
        isError: false
      })
    })
  )

  it.effect('tells the agent a timed-out script still runs in the user’s preview', () =>
    Effect.gen(function* () {
      const { tool } = yield* recordingWindow(
        Effect.fail(new HtmlCaptureError({ reason: 'timeout', message: 'no frame in 15 s' }))
      )
      const result = yield* tool.run({ title: 'Loop', html: TABLE }, RUN_SCOPE)
      assert.deepStrictEqual(result.content[0], {
        type: 'text',
        text: 'Showed "Loop" to the user, but no screenshot was taken (timeout): no frame in 15 s A script may not finish; the user\'s preview still runs it.'
      })
    })
  )
})

describe('HtmlPreviewInput', () => {
  const decodes = (input: unknown): boolean =>
    Schema.decodeUnknownExit(HtmlPreviewInput)(input)._tag === 'Success'

  it.each([
    ['an empty title', { title: '', html: TABLE }],
    ['a 121-character title', { title: 'x'.repeat(121), html: TABLE }],
    ['html longer than PREVIEW_HTML_MAX', { title: 'Big', html: 'x'.repeat(PREVIEW_HTML_MAX + 1) }],
    ['a 319 px screenshotWidth', { title: 'Narrow', html: TABLE, screenshotWidth: 319 }],
    ['a 1601 px screenshotWidth', { title: 'Wide', html: TABLE, screenshotWidth: 1601 }],
    ['a fractional screenshotWidth', { title: 'Odd', html: TABLE, screenshotWidth: 720.5 }]
  ])('rejects %s', (_case, input) => {
    assert.isFalse(decodes(input))
  })

  it.each([
    ['a 1-character title and empty html', { title: 'x', html: '' }],
    ['a 120-character title', { title: 'x'.repeat(120), html: TABLE }],
    ['html of exactly PREVIEW_HTML_MAX', { title: 'Big', html: 'x'.repeat(PREVIEW_HTML_MAX) }],
    ['a 1600 px screenshotWidth', { title: 'Edge', html: TABLE, screenshotWidth: 1600 }],
    ['a 320 px screenshotWidth', { title: 'Edge', html: TABLE, screenshotWidth: 320 }]
  ])('accepts %s', (_case, input) => {
    assert.isTrue(decodes(input))
  })
})
