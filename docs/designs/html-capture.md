# Design: HTML capture in Electron main (PR 2 of #295)

Scope: module scope. A new capability that renders an HTML string in a hidden window in Electron
main and returns a PNG, offered to plugin host entries as `ctx.window.captureHtml`. ADR-0092
records the decision; this spec records how it is built.

## Callers and contract

The only planned caller is the `dia-html-preview` plugin (PR 3). It builds the full document
(theme tokens, CSP `<meta>`, the agent's HTML) and calls:

```ts
const capture = yield* ctx.window.captureHtml({ html, width: 720, maxHeight: 4000 })
// capture: { png, contentHeight, capturedHeight, console }
```

### Shared schemas (`src/shared/domain/html-capture.ts`, platform-neutral, ADR-0013)

```ts
/** What to render: `html` is a complete document of at most 512,000 characters; `width` is the
 *  viewport width in CSS pixels; `maxHeight` caps the captured height in CSS pixels. */
export const HtmlCaptureRequest = Schema.Struct({
  html: Schema.String.check(Schema.isMaxLength(512_000)),
  width: Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1600 })),
  maxHeight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
})
export type HtmlCaptureRequest = typeof HtmlCaptureRequest.Type

/** A warning or error the page wrote to its console, or an uncaught error, with its line.
 *  `message` is at most 2,000 characters; a longer message is cut to that length. */
export const CapturedConsoleMessage = Schema.Struct({
  level: Schema.Literals(['warning', 'error']),
  message: Schema.String.check(Schema.isMaxLength(2_000)),
  line: Schema.Int
})
export type CapturedConsoleMessage = typeof CapturedConsoleMessage.Type

/** The rendered page: `png` is `request.width` × `capturedHeight` pixels; `contentHeight` is the
 *  page's full height in CSS pixels, which exceeds `capturedHeight` when the page was cut at
 *  `maxHeight`; `console` holds at most 20 messages, oldest first. */
export const HtmlCapture = Schema.Struct({
  png: Schema.Uint8Array,
  contentHeight: Schema.Int,
  capturedHeight: Schema.Int,
  console: Schema.Array(CapturedConsoleMessage)
})
export type HtmlCapture = typeof HtmlCapture.Type

/** Why a capture produced no PNG. `timeout` may succeed on a retry; the others will not.
 *  `invalid-request` means a request field is out of range. */
export const HtmlCaptureFailureReason = Schema.Literals([
  'invalid-request',
  'timeout',
  'crashed',
  'load-failed',
  'failed'
])
export type HtmlCaptureFailureReason = typeof HtmlCaptureFailureReason.Type
```

`Schema.Uint8Array` encodes to a `Uint8Array` under `Schema.encodeSync` (only the JSON
serializer turns it into base64: `effect/src/Schema.ts`, `Uint8Array` JSDoc), and `parentPort`
structured-clones typed arrays, so the PNG crosses processes as bytes.

### Messages (`src/shared/ipc/host-process.ts`)

```ts
/** Host → main: render `request` and answer with {@link HtmlCaptured} carrying `requestId`. */
export const CaptureHtml = Schema.TaggedStruct('CaptureHtml', {
  requestId: Schema.String,
  request: HtmlCaptureRequest
})

/** Outcome of a {@link CaptureHtml} that produced a PNG. */
export const HtmlCaptureSucceeded = Schema.TaggedStruct('Succeeded', { capture: HtmlCapture })

/** Outcome of a {@link CaptureHtml} that produced no PNG, with a `message` for logs. */
export const HtmlCaptureFailed = Schema.TaggedStruct('Failed', {
  reason: HtmlCaptureFailureReason,
  message: Schema.String
})

/** Either outcome of a {@link CaptureHtml}. */
export const HtmlCaptureOutcome = Schema.Union([HtmlCaptureSucceeded, HtmlCaptureFailed])
export type HtmlCaptureOutcome = typeof HtmlCaptureOutcome.Type

/** Main → Host: the outcome of the {@link CaptureHtml} with `requestId`. */
export const HtmlCaptured = Schema.TaggedStruct('HtmlCaptured', {
  requestId: Schema.String,
  outcome: HtmlCaptureOutcome
})
```

`CaptureHtml` joins `HostToMainMessage`; `HtmlCaptured` joins `MainToHostMessage`.
`HtmlCaptureSucceeded`, `HtmlCaptureFailed` and `HtmlCaptureOutcome` live in
`src/shared/domain/html-capture.ts` with the other capture schemas, because main's capturer
returns an `HtmlCaptureOutcome` without referring to the messages.

### Plugin API (`src/shared/plugin/api.ts`)

```ts
export interface PluginWindow {
  readonly attended: Stream.Stream<boolean>
  readonly notify: (notification: AgentNotification) => Effect.Effect<void>
  /**
   * Renders `request.html` in a hidden window that loads nothing from the network and cannot
   * navigate or open windows, and returns a PNG of its top `request.maxHeight` CSS pixels with
   * the page's console warnings and errors. Scripts have about 300 ms after the page loads to
   * finish drawing. Fails with {@link HtmlCaptureError} when a request field is out of range, the
   * capture does not complete within 60 seconds (15 seconds of rendering plus time queued behind
   * other captures), the page's renderer crashes, the page fails to load, or the capture fails
   * for any other reason (an empty image). Only reason `timeout` is worth retrying. Interrupting
   * it discards the result; a capture main has started still runs to completion. Layout that
   * reads the viewport height (`100vh`, `window.innerHeight`) sees a viewport 1 px tall.
   */
  readonly captureHtml: (request: HtmlCaptureRequest) => Effect.Effect<HtmlCapture, HtmlCaptureError>
}

/** Why {@link PluginWindow.captureHtml} produced no PNG: `reason`, and a `message` for logs. */
export class HtmlCaptureError extends Data.TaggedError('HtmlCaptureError')<{
  readonly reason: HtmlCaptureFailureReason
  readonly message: string
}> {}
```

`HtmlCaptureError` never crosses a process (the wire form is `Failed`), so it is a
`Data.TaggedError` in `api.ts`, like `ActivityRunFailed` (`api.ts:120`). `src/host/plugin-api.ts`
re-exports `HtmlCaptureRequest`, `HtmlCapture` and the error, so a plugin imports them from
`@dia/plugin`. `PLUGIN_API_VERSION` in `src/shared/plugin/manifest.ts` goes from `0.0.48` to `0.0.49`, and
the `api` field of every `plugins/*/plugin.json` follows.

## Host side (`src/host/services/app-window.ts`)

`AppWindow` gains `captureHtml` and `settleCapture(requestId: string, outcome: HtmlCaptureOutcome)`.

- `captureHtml` first decodes the request with `Schema.decodeUnknownEffect(HtmlCaptureRequest)`;
  a decode failure fails with reason `invalid-request` and posts nothing.
- It then runs `Semaphore.withPermits(semaphore, 1)` over the post and the wait, where
  `semaphore` has 2 permits and is owned by `AppWindow`, all under one
  `Effect.timeout(Duration.seconds(60))`. The 60 s count from the call and cover the permit
  wait, so a timeout while queued posts nothing; a timeout while waiting for main releases the
  permit, and main's own semaphore bounds the capture still running there.
- Inside the permit it takes the next request id from a counter owned by `AppWindow`, stores a
  `Deferred` in a `Map<string, Deferred>`, posts `CaptureHtml`, and awaits the deferred.
  `Effect.ensuring` around those three removes the entry, so an interrupted or timed-out call
  leaves nothing behind. A `Failed` outcome fails with `HtmlCaptureError` of the same reason.
- `settleCapture` completes the deferred with that id; an id with no entry (an interrupted call)
  is logged at debug and dropped.
- `host-main.ts` `handleMainMessage` unpacks `HtmlCaptured` and calls `settleCapture`.
- `host-plugins.ts` passes `captureHtml` into `window`.

The counter restarts with each Host process. Main never sends one Host the answer to another
Host's request (see below), so ids need to be unique only within one Host process.

## Main side

### `src/main/host-process.ts`

`startHostProcess` takes `onCaptureHtml: (request: HtmlCaptureRequest) => Effect<HtmlCaptureOutcome>`.
In `runOnce`, `child.on('message')` branches on `CaptureHtml` before the generic
`Queue.offerUnsafe(messages, ...)`, as it does for `Notify`, and offers it to a capture queue of
that run, so `awaitMessage` never discards it. After the `Ready` handshake, next to the
`completion` fork, a fiber forked with `Effect.forkScoped` in `runOnce`'s scope takes each request, forks
`onCaptureHtml` for it in the same scope, and answers with
`child.postMessage(encodeToHost(HtmlCaptured.make(...)))` on that run's `child`. When the Host
exits, `runOnce`'s scope closes, which interrupts its captures, destroys their windows and
discards their answers, so an answer never reaches a later Host. Each capture runs inside its
own `Effect.scoped`, so its window is destroyed when it ends. `runOnce` captures its services
with `Effect.context()`; `decodeFromHost` becomes `Schema.decodeUnknownResult`, and on a failure
the callback runs `Effect.logWarning('Undecodable Host message', { issue })` with
`Effect.runForkWith(services)`, so the warning goes through main's logger. The capture never runs from
inside a Node event callback, so it logs through main's logger.

### `src/main/html-capture.ts`

`makeHtmlCapturer: Effect<(request: HtmlCaptureRequest) => Effect<HtmlCaptureOutcome>>` is built
inside the `app.whenReady` callback in `index.ts` and passed as `onCaptureHtml`. Building it
configures the `html-capture` session once and makes a `Semaphore` of 2. The returned function
never fails: `Effect.catchCause` around the whole capture maps any unexpected failure or defect
to `Failed` with reason `failed`.

Session (no `persist:` prefix, so in memory only):

- `webRequest.onBeforeRequest` cancels every request whose URL does not start with `data:`.
- `enableNetworkEmulation({ offline: true })`, so a request that `webRequest` does not see
  still fails.
- `setPermissionRequestHandler` denies every permission.

One capture:

1. Acquire a permit from the semaphore, so at most two hidden windows exist.
2. Acquire (`Effect.acquireRelease`, release = `window.destroy()`) a `BrowserWindow`:
   `show: false`, `frame: false`, `width: request.width`, `height: 1`, `minHeight: 1`,
   `useContentSize: true`,
   `webPreferences: { partition: 'html-capture', sandbox: true, contextIsolation: true,
   nodeIntegration: false, javascript: true, devTools: false, spellcheck: false,
   backgroundThrottling: false }`.
3. On the window: `setWindowOpenHandler(() => ({ action: 'deny' }))`; `will-navigate` and
   `will-redirect` call `preventDefault()`; `console-message` passes `{ level, message,
   lineNumber }` (Electron 45 `WebContentsConsoleMessageEventParams`) to
   `keepConsoleMessage`; `render-process-gone` fails the capture with `crashed`.
4. `loadURL('data:text/html;base64,' + Base64.encode(html))`. Its promise rejects when the main
   frame fails to load, which fails the capture with `load-failed`; a subframe that fails to load
   (a blocked `<iframe src="https://…">`) does not reject it.
5. After `did-finish-load`, `insertCSS('html{scrollbar-width:none}::-webkit-scrollbar{display:none}')`
   so measurement and capture use the full `width` with no scrollbar, then `executeJavaScript('document.fonts.ready.then(() => undefined)')`,
   then wait `Duration.millis(300)`.
6. `contentHeight` = `executeJavaScript('Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0))')`
   (in a 1 px viewport `scrollHeight` is the content height, including content that overflows an
   `html, body { height: 100% }` box);
   `capturedHeight` = `clampCapturedHeight(contentHeight, request.maxHeight)`.
7. `setContentSize(request.width, capturedHeight)`, wait `Duration.millis(100)`, then
   `capturePage(undefined, { stayHidden: true })`. An empty image fails with `failed`. When the
   image is not `request.width` × `capturedHeight` (a display scale factor other than 1),
   `resize({ width: request.width, height: capturedHeight })`. `toPNG()` gives the bytes.
8. Steps 2–7 run under `Effect.timeout(Duration.seconds(15))`, which starts once the permit is
   held; a timeout fails with `timeout`.

Each capture logs its start (width, html length), its outcome (reason, or PNG size and heights)
and its duration.

### `src/main/html-capture-console.ts` (no `electron` import)

- `keepConsoleMessage(kept, params)`: appends `{ level, message, line }` when `level` is
  `warning` or `error` and fewer than 20 are kept, with `message` cut to 2,000 characters.
- `clampCapturedHeight(contentHeight, maxHeight)`: `Math.min(contentHeight, maxHeight)`, at
  least 1.

## Docs

Every new export carries a JSDoc: `makeHtmlCapturer`, `keepConsoleMessage`,
`clampCapturedHeight`, `HtmlCaptureError`, `HtmlCaptureOutcome`, `HtmlCaptureSucceeded`,
`HtmlCaptureFailed`, `CaptureHtml`, `HtmlCaptured` and the shared schemas. The `AppWindow` JSDoc
gains `captureHtml` and `settleCapture`, the `startHostProcess` JSDoc gains `onCaptureHtml`, and
`PluginWindow.captureHtml` has the JSDoc above.

ADR-0092 names `ctx.window.captureHtml` as the plugin surface and says the partition lets
`data:` URLs through (amended in commit 422aad76, on PR 1's branch).

## Established in Electron 45 on Windows

A scratch script ran `makeHtmlCapturer` in Electron on 2026-12-05 (results under Proof). It
established:

- `capturePage(undefined, { stayHidden: true })` on a `show: false`, frameless window returns
  the page's pixels, at `request.width` × `capturedHeight` (the display scale factor was handled
  by `resize`).
- The top-level `data:` URL loads with `onBeforeRequest` and offline network emulation in place;
  `fetch`, `WebSocket` and `<img>` requests to `https://` fail.
- In the 1 px tall viewport, a 100 px page measures 100 and an `html, body { height: 100% }`
  page with 2,000 px of content measures 2,000.
- A 4,000 px tall capture is not clamped.
- A 512,000-character document loads as a base64 `data:` URL.
- A blocked subframe fires `did-fail-load` with `isMainFrame` false and `loadURL` still
  resolves.
- In an unpackaged build, Electron adds an "Electron Security Warning (Insecure
  Content-Security-Policy)" warning to the console of a page with no CSP or with `unsafe-eval`.
  Its `sourceId` is the page's own `data:` URL, so `keepConsoleMessage` keeps it. A packaged
  build does not print it, and the `dia-html-preview` document sets a CSP without
  `unsafe-eval`.

Not established: a capture taller than 4,000 px up to `maxHeight` 10,000. If Windows clamps
the window there, the fallback is the `Page.captureScreenshot` command with
`captureBeyondViewport` through `webContents.debugger`.

## Tests

No test can create a `BrowserWindow` (vitest runs in Node). Tests cover the schemas, the Host
side and the pure parts of main; the Electron part is proved in Electron.

- `src/shared/domain/html-capture.test.ts`: `width` 319 and 1601 are rejected and 320 and 1600
  accepted; `maxHeight` 0 and 10,001 rejected; `html` of 512,001 characters rejected and of
  512,000 accepted.
- `src/shared/ipc/host-process.test.ts` (new): `CaptureHtml` decodes as a `HostToMainMessage`
  and not as a `MainToHostMessage`, and `HtmlCaptured` the reverse; `HtmlCaptured` round-trips
  through `encodeSync`/`decodeUnknown` with the PNG still a `Uint8Array` of the same bytes.
- `src/host/services/app-window.test.ts`: `captureHtml` posts one `CaptureHtml` and succeeds
  with the capture settled for its id; a `Failed` outcome fails with `HtmlCaptureError` of the
  same reason; a request with `width` 100 fails with `invalid-request` and posts nothing; a
  third concurrent call posts only after one of the first two settles; a call queued at 30 s
  behind two unsettled calls fails with `timeout` at 90 s, 60 s after its own call; a settle for
  another id leaves it waiting; with no settle it fails with reason `timeout` after 60 seconds of
  `TestClock`; interrupting it then settling its id is dropped without error.
- `src/main/html-capture-console.test.ts`: `info` and `debug` are dropped; the 21st message is
  dropped; a 2,001-character message is cut to 2,000; `clampCapturedHeight` gives `maxHeight`
  for a taller page, the height for a shorter one, and 1 for 0.

## Proof (PR 2)

PR 2 has no caller that an agent can reach. Its proof is a scratch Electron script (not
committed) that runs the built capturer on these pages and records each result:

| Page | Expected |
| --- | --- |
| a table and a `<canvas>` drawn in `requestAnimationFrame` | PNG shows both |
| a 100 px tall page | `capturedHeight` about 100 |
| `html, body { height: 100% }` with 2,000 px of content | `contentHeight` about 2,000 |
| a 6,000 px tall page with `maxHeight` 4,000 | `contentHeight` 6,000, `capturedHeight` 4,000 |
| 3,000 words of wrapped text | no scrollbar, no blank band at the bottom |
| a script that throws | the error is in `console` |
| `fetch('https://example.com')`, `new WebSocket('wss://example.com')`, `<img src="https://example.com/a.png">` | each fails; the fetch rejection is in `console` |
| a 512,000-character document | PNG returned |
| `while (true) {}` | `Failed` with `timeout` after 15 s |

PR 3 proves the whole path in the app.

## Refinement record

Round 1 (critic: sonnet):

| # | Finding | Tag | Decision |
| --- | --- | --- | --- |
| 1 | `Schema.TaggedErrorClass` does not exist | blocker | applied: `Schema.TaggedError` (Schema.ts:16775) |
| 2 | union members used before declaration | blocker | applied: declared first, plus `HtmlCaptureOutcome` |
| 3a | a late answer reaches a restarted Host | blocker | applied: captures run in `runOnce`'s scope and answer that run's `child` |
| 3b | time-prefixed request ids | blocker | rejected: 3a makes a cross-Host answer impossible |
| 4 | capture can hang or throw outside `Failed` | major | applied: `failed` reason, `catchCause`, 60 s Host timeout |
| 5 | subframe `did-fail-load` fails the capture | major | applied: main frame only |
| 6 | `scrollHeight` is at least the viewport height | major | applied: 1 px window, `getBoundingClientRect` |
| 7 | hidden window throttles `rAF` | major | applied: `backgroundThrottling: false`, empty image is `failed` |
| 8 | `webRequest` is one layer | major | applied: offline network emulation |
| 9 | capture forked from a Node callback loses the logger | major | applied via 3a |
| 10 | 512,000 limit not in the schema; unbounded console text | major | applied |
| 11 | tests import `electron`; missing cases | major | applied: pure module, schema and protocol tests |
| 12 | ADR-0092 says service key | minor | applied; glossary entry rejected: "capture" is not a user-facing term |
| 13 | `settleCapture` takes the wire message | minor | applied |
| 14 | resize by width only | minor | applied: resize to `width` × `capturedHeight` |
| 15 | fixed 300 ms wait | minor | applied: `document.fonts.ready` then 300 ms, stated in JSDoc |
| 16 | session setup point unnamed | minor | applied |
| 17 | `HtmlCapture.width` repeats the request | minor | applied: dropped |

Round 2 (critic: sonnet):

| # | Finding | Tag | Decision |
| --- | --- | --- | --- |
| 1 | request is never validated; an out-of-range field becomes a defect or a 60 s timeout | major | applied: Host decodes first, `invalid-request` reason, main logs undecodable messages |
| 2 | `getBoundingClientRect` gives 1 px for `html, body { height: 100% }` | major | applied: `scrollHeight` of `html` and `body` in the 1 px viewport |
| 3 | a framed Windows window cannot be 1 px tall | minor | applied: `frame: false`, `minHeight: 1` |
| 4 | `HtmlCaptureError` file and kind inconsistent | minor | applied: `Data.TaggedError` in `api.ts` |
| 5 | timed-out requests keep running in main; unbounded queue | minor | applied: Host-side semaphore of 2, JSDoc states a started capture runs to completion |
| 6 | `CaptureHtml` could land in `awaitMessage`'s queue | minor | applied: branch before the generic queue, fork after `Ready` |

Round 3 (critic: sonnet):

| # | Finding | Tag | Decision |
| --- | --- | --- | --- |
| 1 | the 60 s timeout excludes the Host permit wait | major | applied: one timeout over permit, post and wait; test added |
| 2 | a scrollbar in the 1 px viewport narrows layout and inflates the height (unverified) | major | applied: `insertCSS` hides scrollbars; proof row and Unverified item added |
| 3 | a minimum window height or `innerHeight`-based layout | minor | applied: JSDoc states the 1 px viewport; device emulation fallback listed |
| 4 | decode warning logged from a Node callback; capture scope unstated | minor | applied: `runForkWith(services)`, `Effect.scoped` per capture |
| 5 | JSDoc coverage and version file unnamed | minor | applied |
| 6 | JSDoc omits `failed` and retry guidance | minor | applied |

The round budget (3, medium effort) is spent. No finding was escalated.
