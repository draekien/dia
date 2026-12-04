import {
  type CapturedConsoleMessage,
  HtmlCaptureFailed,
  type HtmlCaptureFailureReason,
  type HtmlCaptureOutcome,
  type HtmlCaptureRequest,
  HtmlCaptureSucceeded
} from '@shared/domain/html-capture'
import { Cause, Clock, Data, Deferred, Duration, Effect, Semaphore } from 'effect'
import { Base64 } from 'effect/encoding'
import { BrowserWindow, type NativeImage, session, type WebContents } from 'electron'
import { clampCapturedHeight, keepConsoleMessage } from './html-capture-console'

const PARTITION = 'html-capture'
const CONCURRENT_CAPTURES = 2
const RENDER_TIMEOUT = Duration.seconds(15)
const SETTLE_AFTER_LOAD = Duration.millis(300)
const SETTLE_AFTER_RESIZE = Duration.millis(100)
const HIDE_SCROLLBARS = 'html{scrollbar-width:none}::-webkit-scrollbar{display:none}'
const MEASURE_HEIGHT =
  'Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0))'

class CaptureFailed extends Data.TaggedError('CaptureFailed')<{
  readonly reason: HtmlCaptureFailureReason
  readonly message: string
}> {}

const isolateCaptureSession = (): void => {
  const captureSession = session.fromPartition(PARTITION)
  captureSession.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !details.url.startsWith('data:') })
  )
  captureSession.enableNetworkEmulation({ offline: true })
  captureSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  captureSession.setPermissionCheckHandler(() => false)
}

const openHiddenWindow = (width: number) =>
  Effect.acquireRelease(
    Effect.sync(
      () =>
        new BrowserWindow({
          show: false,
          frame: false,
          width,
          height: 1,
          minHeight: 1,
          useContentSize: true,
          webPreferences: {
            partition: PARTITION,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            javascript: true,
            devTools: false,
            spellcheck: false,
            backgroundThrottling: false
          }
        })
    ),
    (window) =>
      Effect.sync(() => {
        if (!window.isDestroyed()) window.destroy()
      })
  )

const lockDown = (contents: WebContents, crashed: Deferred.Deferred<never, CaptureFailed>) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-redirect', (event) => event.preventDefault())
  contents.on('render-process-gone', (_event, details) => {
    Deferred.doneUnsafe(
      crashed,
      Effect.fail(new CaptureFailed({ reason: 'crashed', message: details.reason }))
    )
  })
}

const fromPromise = <A>(
  reason: HtmlCaptureFailureReason,
  run: () => Promise<A>
): Effect.Effect<A, CaptureFailed> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new CaptureFailed({ reason, message: String(cause) })
  })

const measureContentHeight = (contents: WebContents) =>
  Effect.gen(function* () {
    const height: unknown = yield* fromPromise('failed', () =>
      contents.executeJavaScript(MEASURE_HEIGHT)
    )
    if (typeof height !== 'number' || !Number.isInteger(height)) {
      return yield* new CaptureFailed({
        reason: 'failed',
        message: `The page reported a height of ${String(height)}`
      })
    }
    return height
  })

const toCssPixels = (
  image: NativeImage,
  width: number,
  height: number
): Effect.Effect<NativeImage, CaptureFailed> => {
  const size = image.getSize()
  if (size.width === width && size.height === height) return Effect.succeed(image)
  const scaledHeight = (size.height * width) / size.width
  if (Math.abs(scaledHeight - height) > 2) {
    return Effect.fail(
      new CaptureFailed({
        reason: 'failed',
        message: `The window rendered ${size.width}×${size.height} px for a ${width}×${height} px page`
      })
    )
  }
  return Effect.succeed(image.resize({ width, height }))
}

const render = (request: HtmlCaptureRequest) =>
  Effect.scoped(
    Effect.gen(function* () {
      const window = yield* openHiddenWindow(request.width)
      const contents = window.webContents
      const crashed = yield* Deferred.make<never, CaptureFailed>()
      let consoleMessages: ReadonlyArray<CapturedConsoleMessage> = []
      lockDown(contents, crashed)
      contents.on('console-message', (event) => {
        consoleMessages = keepConsoleMessage(consoleMessages, event)
      })

      const capture = Effect.gen(function* () {
        yield* fromPromise('load-failed', () =>
          contents.loadURL(`data:text/html;base64,${Base64.encode(request.html)}`)
        )
        yield* fromPromise('failed', () => contents.insertCSS(HIDE_SCROLLBARS))
        yield* fromPromise('failed', () =>
          contents.executeJavaScript('document.fonts.ready.then(() => undefined)')
        )
        yield* Effect.sleep(SETTLE_AFTER_LOAD)
        const contentHeight = yield* measureContentHeight(contents)
        const capturedHeight = clampCapturedHeight(contentHeight, request.maxHeight)
        window.setContentSize(request.width, capturedHeight)
        yield* Effect.sleep(SETTLE_AFTER_RESIZE)
        const image = yield* fromPromise('failed', () =>
          contents.capturePage(undefined, { stayHidden: true })
        )
        if (image.isEmpty()) {
          return yield* new CaptureFailed({ reason: 'failed', message: 'The capture was empty' })
        }
        const scaled = yield* toCssPixels(image, request.width, capturedHeight)
        const png = new Uint8Array(scaled.toPNG())
        return { png, contentHeight, capturedHeight, console: consoleMessages }
      })

      return yield* Effect.raceFirst(capture, Deferred.await(crashed))
    })
  ).pipe(
    Effect.timeoutOrElse({
      duration: RENDER_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new CaptureFailed({
            reason: 'timeout',
            message: `The page did not render within ${Duration.format(RENDER_TIMEOUT)}`
          })
        )
    })
  )

const toOutcome = (request: HtmlCaptureRequest): Effect.Effect<HtmlCaptureOutcome> =>
  render(request).pipe(
    Effect.map((capture): HtmlCaptureOutcome => HtmlCaptureSucceeded.make({ capture })),
    Effect.catchTag('CaptureFailed', (failure) =>
      Effect.succeed(HtmlCaptureFailed.make({ reason: failure.reason, message: failure.message }))
    ),
    Effect.catchCause((cause) =>
      Effect.succeed(HtmlCaptureFailed.make({ reason: 'failed', message: Cause.pretty(cause) }))
    )
  )

/**
 * Builds the function main runs for each `CaptureHtml` request from the Host: it renders the
 * request's HTML in a hidden window that loads only `data:` URLs, cannot navigate, open windows or
 * use permissions, and returns the PNG, the page's heights and its console warnings and errors.
 * The function never fails; a failed capture is a `Failed` outcome with its reason. At most two
 * captures render at once and the rest wait. Run it after Electron's `app` is ready, once per
 * process.
 */
export const makeHtmlCapturer = Effect.gen(function* () {
  isolateCaptureSession()
  const permits = yield* Semaphore.make(CONCURRENT_CAPTURES)
  return (request: HtmlCaptureRequest): Effect.Effect<HtmlCaptureOutcome> =>
    permits.withPermits(1)(
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis
        yield* Effect.logInfo('Capturing HTML', {
          width: request.width,
          htmlLength: request.html.length
        })
        const outcome = yield* toOutcome(request)
        const durationMillis = (yield* Clock.currentTimeMillis) - startedAt
        if (outcome._tag === 'Succeeded') {
          yield* Effect.logInfo('Captured HTML', {
            pngBytes: outcome.capture.png.length,
            contentHeight: outcome.capture.contentHeight,
            capturedHeight: outcome.capture.capturedHeight,
            consoleMessages: outcome.capture.console.length,
            durationMillis
          })
        } else {
          yield* Effect.logWarning('HTML capture failed', {
            reason: outcome.reason,
            message: outcome.message,
            durationMillis
          })
        }
        return outcome
      })
    )
})
