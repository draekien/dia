import type {
  CapturedConsoleMessage,
  HtmlCapture,
  HtmlCaptureError,
  PluginWindow
} from '@dia/plugin'
import { type DiaToolResult, diaTool, toolImage, toolText } from '@dia-plugin/dia-tools/tool'
import { Effect } from 'effect'
import { previewDocument } from './document'
import { HtmlPreviewInput } from './input'

const DEFAULT_SCREENSHOT_WIDTH = 720
const SCREENSHOT_MAX_HEIGHT = 4_000

const DESCRIPTION = [
  'Show the user a self-contained HTML document inline in this thread: a table, chart, diagram or small interactive page that explains something better than Markdown.',
  'The user sees it in the thread, up to 480 px tall with an Expand control.',
  `You get back a PNG screenshot of its top ${SCREENSHOT_MAX_HEIGHT} px at screenshotWidth, its content height, and up to 20 console warnings and errors, so you can check it.`,
  'The page loads nothing from the network: inline every style, script and image (data: URLs).',
  'Do not size content with 100vh or window.innerHeight: they read as 1 px in the screenshot, and the inline preview grows to its 480 px limit.',
  "The screenshot uses the operating system's light or dark setting, and the user's preview uses dia's, so their colours can differ.",
  'To revise a preview, call the tool again with the whole fixed document.'
].join(' ')

const consoleLine = (message: CapturedConsoleMessage): string =>
  `${message.level} line ${message.line}: ${message.message}`

const sizeText = (width: number, capture: HtmlCapture): string => {
  const size = `${width}×${capture.capturedHeight} px of ${capture.contentHeight} px content`
  return capture.capturedHeight < capture.contentHeight
    ? `${size} (cut at ${capture.capturedHeight} px)`
    : size
}

const summaryText = (title: string, width: number, capture: HtmlCapture): string => {
  const lines = [`Showed "${title}" to the user. Screenshot: ${sizeText(width, capture)}.`]
  if (capture.console.length > 0) {
    lines.push(`Console (${capture.console.length}):`, ...capture.console.map(consoleLine))
  }
  return lines.join('\n')
}

const failureText = (title: string, error: HtmlCaptureError): string => {
  const text = `Showed "${title}" to the user, but no screenshot was taken (${error.reason}): ${error.message}`
  return error.reason === 'timeout'
    ? `${text} A script may not finish; the user's preview still runs it.`
    : text
}

const captured = (title: string, width: number, capture: HtmlCapture): DiaToolResult => ({
  content: [
    { type: 'text', text: summaryText(title, width, capture) },
    toolImage(capture.png, 'image/png')
  ],
  isError: false
})

/**
 * The `html_preview` dia tool: it returns a screenshot of the agent's document with its size and
 * console errors, while the renderer shows the same document inline from the call's input. Pass
 * the plugin's `ctx.window` and register it with `when: isRunScope`. A failed screenshot is not a
 * failed call, because the user still sees the preview.
 */
export const htmlPreviewTool = (window: Pick<PluginWindow, 'captureHtml'>) =>
  diaTool({
    name: 'html_preview',
    description: DESCRIPTION,
    input: HtmlPreviewInput,
    run: Effect.fn('HtmlPreview.run')(function* (input) {
      const width = input.screenshotWidth ?? DEFAULT_SCREENSHOT_WIDTH
      return yield* window
        .captureHtml({
          html: previewDocument(input.html),
          width,
          maxHeight: SCREENSHOT_MAX_HEIGHT
        })
        .pipe(
          Effect.tap((capture) =>
            Effect.logInfo('html_preview captured', {
              width,
              contentHeight: capture.contentHeight,
              capturedHeight: capture.capturedHeight,
              consoleCount: capture.console.length
            })
          ),
          Effect.map((capture) => captured(input.title, width, capture)),
          Effect.catchTag('HtmlCaptureError', (error) =>
            Effect.logWarning('html_preview capture failed', { reason: error.reason }).pipe(
              Effect.as(toolText(failureText(input.title, error)))
            )
          )
        )
    })
  })
