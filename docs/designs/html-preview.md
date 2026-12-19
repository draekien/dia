# Design: `dia-html-preview`, an inline HTML preview tool (PR 3 of #295)

Scope: module scope. A new plugin `plugins/dia-html-preview` gives agents in thread runs an
`html_preview` tool. A `ToolCallViewsSlot` in `dia-chat` lets a plugin draw a tool call in place
of the default row, outside steps sections. Main refuses every subframe navigation in dia's
window. ADR-0092 records the capture and the tool result type; this spec records the inline view,
the slot and main's subframe-navigation refusal. `docs/designs/html-capture.md` specifies
`ctx.window.captureHtml`, which this plugin calls.

## User journey

1. The user asks an agent in a thread for something a table, chart or diagram explains better.
2. The agent calls `html_preview` with a title and an HTML document. While the input streams, the
   call is a row in the turn's steps section; the row, and the running summary when it is the
   latest step, read `receiving input, 42.0 KB`.
3. When the call has returned (about a second after approval, while the screenshot is taken), the
   row leaves the section and a preview card takes its place in the turn: a section with steps on
   both sides of the call splits in two around the card, and one with no other step disappears. The
   user reads it without opening anything: the title, then the rendered document, as tall as its
   content up to 480 px, scrolling inside the card beyond that. No HTML runs in dia's window
   before the call returns, so a call waiting on a permission prompt runs nothing.
4. If the document is taller than the card, the user clicks `Expand` and reads it in a dialog
   that fills most of the window. Escape or the close button returns to the thread.
5. The agent receives a screenshot of the same document, its size and its console errors, and
   tells the user what it showed, or calls the tool again with a fixed document.
6. After a restart, reopening the thread shows the same card, rebuilt from the stored input.
7. If the user denied the call, or it failed outside the tool, the thread keeps the default row
   with its reason, and no HTML runs.

## Tool contract (`plugins/dia-html-preview/input.ts`, `tool.ts`)

`input.ts` imports only `effect`, so the renderer can import it; `tool.ts` imports host values
from `@dia/plugin` and only `host.ts` imports it.

```ts
// input.ts
/** Longest `html` an agent may pass: the capture's 512,000-character limit less room for the wrapper. */
export const PREVIEW_HTML_MAX = 500_000

/** What an agent passes to `html_preview`; also decodes a stored call's input in the renderer. */
export const HtmlPreviewInput = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)).annotate({
    description: 'A short title shown above the preview.'
  }),
  html: Schema.String.check(Schema.isMaxLength(PREVIEW_HTML_MAX)).annotate({
    description:
      'A self-contained HTML document or fragment. Inline <style> and <script> only: the preview ' +
      'loads nothing from the network and cannot navigate. Use the CSS variables ' +
      '--dia-background, --dia-surface, --dia-ink, --dia-ink-muted, --dia-border, --dia-primary, ' +
      "--dia-primary-text and --dia-chart-1 to --dia-chart-5 to match dia's light or dark theme. " +
      'Use --dia-primary for fills and borders, and --dia-primary-text for orange text and links.'
  }),
  screenshotWidth: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1600 })).annotate({
      description:
        'Viewport width, in CSS pixels, of the screenshot returned to you. Default 720. The ' +
        'user’s preview is as wide as the thread.'
    })
  )
})

// tool.ts
/** The `html_preview` dia tool. Register it for run scopes; `window` is the plugin's `ctx.window`. */
export const htmlPreviewTool = (window: Pick<PluginWindow, 'captureHtml'>) =>
  diaTool({ name: 'html_preview', description: '…', input: HtmlPreviewInput, run })
```

The tool description says: the user sees the document inline in the thread, up to 480 px tall
with an Expand control; the agent gets back a PNG screenshot of the top 4,000 px at
`screenshotWidth`, the content height, and up to 20 console warnings and errors; content must not
be sized with `100vh` or `window.innerHeight`, which read as 1 px in the screenshot and make the
inline preview grow to 480 px (its reported height includes the body margin); the screenshot uses
the OS light or dark setting and the preview uses dia's; to revise a preview, call the tool again.

`run(input)`:

1. `document = previewDocument(input.html)` (below).
2. `window.captureHtml({ html: document, width: input.screenshotWidth ?? 720, maxHeight: 4000 })`.
3. Success →
   ```ts
   { content: [{ type: 'text', text: summary }, toolImage(capture.png, 'image/png')], isError: false }
   ```
   where `summary` is, for example:
   ```
   Showed "Quarterly revenue" to the user. Screenshot: 720×612 px of 612 px content.
   Console (2):
   error line 14: Uncaught TypeError: x is undefined
   warning line 3: Deprecated API
   ```
   A cut capture reads `720×4000 px of 6000 px content (cut at 4000 px)`. With no console lines
   the `Console` block is left out.
4. `HtmlCaptureError` →
   `toolText('Showed "<title>" to the user, but no screenshot was taken (<reason>): <message>')`,
   `isError: false`: the user still sees the preview, so the call did what it is for. Reason
   `timeout` appends ` A script may not finish; the user's preview still runs it.`
5. Logs `Effect.logInfo('html_preview captured', { width, contentHeight, capturedHeight, consoleCount })`
   or `Effect.logWarning('html_preview capture failed', { reason })`.

The result holds no HTML.

`host.ts` registers it as `dia-pull-requests` does, and logs the registration:

```ts
yield* ctx.whenProvided([ToolsKey], ({ tools }) =>
  tools.register(htmlPreviewTool(ctx.window), { when: isRunScope }).pipe(
    Effect.tap(() => Effect.logInfo('html_preview registered', { plugin: ctx.name }))))
```

## Preview document (`plugins/dia-html-preview/document.ts`, imported by host and renderer)

One function builds the document that both the inline iframe and the capture render, so the
agent's screenshot shows what the user sees. It imports nothing from the DOM or the renderer API.
`tsconfig.node.json` takes it through `plugins/**/*.ts`; `tsconfig.web.json` lists it, as it
lists `plugins/dia-pull-requests/summary.ts`, because a renderer `.tsx` imports it.

```ts
/** The complete, sandbox-safe document for an agent's `html`. Pass `theme` to fix the `--dia-*`
 *  tokens to dia's light or dark theme, as the inline preview does; omit it for a `captureHtml`
 *  request, whose tokens then follow the OS light or dark setting. */
export const previewDocument = (html: string, theme?: 'light' | 'dark'): string
```

Output with no `theme`, in order:

```html
<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<style>
:root { color-scheme: light dark; --dia-background: <light>; … }
@media (prefers-color-scheme: dark) { :root { --dia-background: <dark>; … } }
html { background: var(--dia-background); color: var(--dia-ink); font: 14px/1.43 system-ui, sans-serif; }
body { margin: 12px; }
</style>
<script>/* posts { diaPreviewHeight } to parent on load and on every resize of <html> */</script>
</head><body>
<!-- the agent's html -->
</body></html>
```

- With a `theme`, the `<style>` block's first two rules are replaced by one:
  `:root { color-scheme: <theme>; --dia-background: <theme value>; … }`, with no media query.
- The CSP `<meta>` comes before the agent's markup. CSP3 §3.3: "policies in meta elements are not
  applied to content which precedes them". A later policy cannot loosen it: "Adding additional
  policies can only further restrict the capabilities of the protected resource" (MDN,
  `Content-Security-Policy`). The values are paperclip's
  (`.repos/paperclip/ui/src/lib/html-preview.ts`).
- Tokens: `PREVIEW_TOKENS`, a `{ light, dark }` table of the `index.css` values of `--background`,
  `--card`, `--foreground`, `--muted-foreground`, `--border`, `--primary`, `--primary-text` and `--chart-1` to
  `--chart-5`, emitted as `--dia-background`, `--dia-surface`, `--dia-ink`, `--dia-ink-muted`,
  `--dia-border`, `--dia-primary`, `--dia-primary-text` and `--dia-chart-1` to `--dia-chart-5`. The font is `system-ui`: Mona Sans is loaded in neither context.
- Theme: the renderer passes dia's resolved theme, so the iframe's tokens are fixed in the
  document. The capture passes none, so its tokens follow `prefers-color-scheme`, which in the
  capture window is the OS setting (`nativeTheme.themeSource` is never set, so it is `system`).
  They differ only when the user pins dia to the theme opposite to the OS (user decision).
  An earlier design relied on the iframe's CSS `color-scheme` to set the embedded document's
  `prefers-color-scheme` (CSS Color Adjustment 1 §2.1). The proof run showed that Chromium does
  not apply it reliably before the document's scripts run: a canvas script that read
  `getComputedStyle(document.documentElement).getPropertyValue('--dia-chart-1')` at load drew
  with the light values while dia and the CSS-styled table were dark.
- Height reporter: `parent.postMessage({ diaPreviewHeight: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*')`
  on `load` and from a `ResizeObserver` on `<html>`. `<html>` has auto height, so this is the
  content height even when it is below the iframe's height (`scrollHeight` is at least the
  viewport). In the capture window `parent === window`; nothing listens.

## Main: no subframe navigation (`src/main/index.ts`)

The CSP blocks subresources but not navigation: a script in the iframe can set `location.href`,
and a `<meta http-equiv="refresh">` can load a page. `sandbox` without `allow-top-navigation`
stops only navigation of dia's window. Main adds, beside the existing `will-navigate` handler:

`src/main/subframe-navigation.ts` (no `electron` import, so it is unit-tested):

```ts
/** Whether dia's window refuses a navigation: any subframe navigation except to an `about:` URL
 *  (`about:srcdoc`, `about:blank`). Main-frame navigations are left to `will-navigate`. */
export const isRefusedSubframeNavigation = (navigation: { readonly isMainFrame: boolean; readonly url: string }): boolean =>
  !navigation.isMainFrame && !navigation.url.startsWith('about:')
```

Registered before `mainWindow.loadURL` (`index.ts:172-176`):

```ts
mainWindow.webContents.on('will-frame-navigate', (event) => {
  if (isRefusedSubframeNavigation(event)) event.preventDefault()
})
```

Any `about:` URL is allowed because the URL the event reports for the initial `srcdoc` load is not
confirmed by a document, and an `about:` page in a sandboxed frame loads nothing.

`will-frame-navigate` "is fired when the main frame or any of its subframes attempts to navigate
… Calling `event.preventDefault()` will prevent the navigation" (Electron 45 `electron.d.ts`,
`WebContents`; `isMainFrame` and `url` at `electron.d.ts:25547,25557`). It is not emitted for
`loadURL` or same-document navigations, so the dev server's page load and HMR WebSocket are not
affected, and DevTools is a separate `webContents`. dia has no other iframe (`grep '<iframe'` over `src/` and `plugins/` finds none).
A refused navigation logs `Effect.logWarning('Refused a subframe navigation', { url })`. The proof
run checks that a preview renders and that both navigations are refused.

## dia-chat: `ToolCallViewsSlot` (`plugins/dia-chat/slots.ts`, `hooks/use-tool-call-views.ts`)

```ts
import type { ToolCallPart } from '@shared/domain/pane-chat'

/** A view that draws a matching tool call in place of the default row, outside steps sections. */
export interface ToolCallView {
  readonly id: string
  readonly order: number
  /** Whether this view draws `part`. Called for every tool call in every render; keep it cheap.
   *  `component` receives only parts for which this returned true. */
  readonly matches: (part: ToolCallPart) => boolean
  readonly component: ComponentType<{ readonly part: ToolCallPart }>
}
/** Plugins add {@link ToolCallView}s here with `addEntry`; the first match by order draws a call. */
export const ToolCallViewsSlot = ListSlot.make<ToolCallView>('chat.toolCallViews')
```

`renderer.ts` declares it with `declareList(ctx, ToolCallViewsSlot)`.

`hooks/use-tool-call-views.ts` is the only reader of the slot (a plugin's hooks live in its
`hooks/` directory, root `CLAUDE.md`):

```ts
import { useList } from '@dia/renderer-plugin'
import type { ToolCallPart } from '@shared/domain/pane-chat'
import type { ComponentType } from 'react'
import { ToolCallViewsSlot } from '../slots'

/** The view that draws one tool call: the contributing plugin, for its error boundary, and the component. */
export interface ToolCallViewFor {
  readonly plugin: string
  readonly component: ComponentType<{ readonly part: ToolCallPart }>
}

/** How the transcript treats tool calls that a plugin view draws. */
export interface ToolCallViews {
  /** Whether `part` is drawn by a view, and so stands outside steps sections: `viewFor(part) !== undefined`. */
  readonly standsAlone: (part: ToolCallPart) => boolean
  /** The first view, by order, that draws `part`; `undefined` when none does. */
  readonly viewFor: (part: ToolCallPart) => ToolCallViewFor | undefined
}

/** The tool-call views plugins have added to `ToolCallViewsSlot`. Call it in any component that lays
 *  out or draws a turn's tool calls, so they agree on which calls stand alone. */
export const useToolCallViews: () => ToolCallViews
```

`useList` of a slot no plugin declared returns an empty list (`list-slots.ts:140-143`), so
`PartView` outside a provider draws the default row.

- `turnBlocks(parts, standsAlone?)` (`src/renderer/src/lib/turn-steps.ts`): a tool call for which
  `isSubagentCall(part) || standsAlone(part)` is its own block between the sections around it, as
  an `Agent` call is today. The parameter is optional; with it absent, the layout is unchanged.
  `liveSection` is unchanged: a standalone call after the last section ends it, as a subagent call
  does, so the activity line shows under the turn.
- `TurnBlocksView` and `PaneChat`'s `activityInSteps` (`pane.tsx:605-608`) both call
  `turnBlocks(parts, views.standsAlone)`, so the two agree on where the activity line goes.
- `PartView` calls `useToolCallViews()` as its first statement, before any early return. For a
  tool call with a view it draws
  `<PluginBoundary plugin={view.plugin} at="chat.toolCallViews" resetKey={view.component} fallback={() => <ToolCallRow part={part} />}><view.component part={part} /></PluginBoundary>`,
  so a view that throws leaves the default row; otherwise `ToolCallRow`. Every caller (live blocks, restored turns at
  `pane.tsx:352-358`, the Subagents panel) therefore draws the view.
- No `PLUGIN_API_VERSION` change: `turnBlocks` gains an optional parameter, and the plugin context
  does not change (`manifest.ts:18-24`). Commit `1ac926d8`, which added `turnBlocks` to the
  renderer plugin API, did not change the version either.

## Renderer (`plugins/dia-html-preview/renderer.ts`, `preview-card.tsx`)

```ts
yield* addEntry(ctx, ToolCallViewsSlot, {
  id: 'html-preview', order: 50, matches: isShownPreview, component: PreviewCard
})
```

- `previewOf(part): Option<{ title, html }>` decodes `part.input` with `HtmlPreviewInput`
  (`Schema.decodeUnknownOption`). `isShownPreview(part)` is
  `part.name === 'mcp__dia__html_preview' && part.state === 'done' && part.isError !== true && Option.isSome(previewOf(part))`.
  A call still running (input streaming, waiting on a permission prompt, or capturing), or whose
  input does not decode, or that was denied or failed, keeps the default row with its `detail`.
  The tool itself never returns `isError: true`. The decode checks a string's length, not its
  content, so running it per render is cheap.
- `PreviewCard({ part })` decodes again to get `{ title, html }` and renders `null` on `None`,
  which `matches` already excludes; the check is for the types. Otherwise it is an
  outline `Item` card, as a subagent card is. Header row: `PanelTop` icon, the title in medium
  weight, and a ghost `xs` `Expand` button (`Maximize2`) at the right. Body: the iframe, full card
  width.
- The iframe: `srcDoc={previewDocument(html, theme)}`, where `theme` is dia's resolved theme; a
  theme change rebuilds the document, which reloads the iframe so its scripts run again in the new
  colours; `sandbox="allow-scripts"` (no
  `allow-same-origin`, `allow-popups`, `allow-forms` or `allow-top-navigation`),
  `referrerPolicy="no-referrer"`, `allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; fullscreen 'none'"`,
  `title={title}`, style `color-scheme: light | dark` from dia's resolved theme. Height: the last
  `diaPreviewHeight` from a `message` event whose `source` is this iframe's `contentWindow`,
  clamped to 480 px; 160 px until the first message. Beyond 480 px the document scrolls inside
  the iframe.
- The resolved theme comes from `document.documentElement.classList.contains('dark')`, observed
  with a `MutationObserver` on its `class` attribute, because `useTheme()` returns the stored
  preference, which may be `system` (`theme-provider.tsx:96-104`).
- `Expand` opens a `Dialog` whose `DialogContent` is `h-[90vh] sm:max-w-[min(96vw,1400px)]`, with
  the title as `DialogTitle` and a second iframe from the same document filling the rest, with no
  height clamp. The second iframe runs the document's scripts again.
- Every export (`isShownPreview`, `previewOf`, `PreviewCard`, `previewDocument`,
  `PREVIEW_TOKENS`, `PREVIEW_HTML_MAX`, `HtmlPreviewInput`, `htmlPreviewTool`, `ToolCallView`,
  `ToolCallViewsSlot`, `ToolCallViewFor`, `ToolCallViews`, `useToolCallViews`,
  `isRefusedSubframeNavigation`) has a JSDoc.
- In an archived transcript the card works the same.

## Files

| File | Change |
| --- | --- |
| `plugins/dia-html-preview/plugin.json` | `{ "name": "dia-html-preview", "api": "0.0.49", "category": "feature", "host": "host.ts", "renderer": "renderer.ts", "load": "eager" }` |
| `plugins/dia-html-preview/host.ts` | Registers the tool |
| `plugins/dia-html-preview/input.ts` | `HtmlPreviewInput`, `PREVIEW_HTML_MAX` |
| `plugins/dia-html-preview/tool.ts` | `htmlPreviewTool`, the summary text |
| `plugins/dia-html-preview/document.ts` | `previewDocument`, `PREVIEW_TOKENS`, the CSP |
| `plugins/dia-html-preview/renderer.ts`, `preview-card.tsx` | The slot entry, `previewOf`, `isShownPreview`, the card |
| `plugins/dia-chat/slots.ts`, `renderer.ts` | `ToolCallViewsSlot` and its declaration |
| `plugins/dia-chat/hooks/use-tool-call-views.ts` | `useToolCallViews` |
| `tsconfig.web.json` | Include `plugins/dia-html-preview/document.ts` and `input.ts` |
| `plugins/dia-chat/transcript-parts.tsx`, `pane.tsx` | `PartView`, `TurnBlocksView`, `activityInSteps` |
| `src/renderer/src/lib/turn-steps.ts` | `standsAlone` |
| `src/main/subframe-navigation.ts`, `src/main/index.ts` | `isRefusedSubframeNavigation` and the `will-frame-navigate` handler |
| `.impeccable/design-full.md` | Turn steps: an "HTML previews" bullet (an outline card outside sections, shown when the call returns; a section with steps on both sides splits around it; header: `PanelTop` icon, the title in medium weight, a ghost `xs` `Expand` button with `Maximize2` at the right; body: the document as tall as its content up to 480 px, 160 px before the first measurement, scrolling beyond 480 px; dia's light or dark tokens; `Expand` opens a dialog 90% of the window tall and up to 1400 px wide, closed by Escape or its close button; a running, denied or failed call keeps its row; the same in an archived transcript); add HTML previews to "Not collapsed" |
| `docs/designs/html-preview.md` | This spec |

## Tests

| Criterion | Test |
| --- | --- |
| The tool returns a text block and a PNG image block; the result holds no HTML | `tool.test.ts`, fake `captureHtml` returning known bytes |
| A cut capture and console lines appear in the summary; no console lines leaves the block out | `tool.test.ts` |
| A capture failure gives one text block, `isError: false`, naming the reason | `tool.test.ts` |
| `screenshotWidth` defaults to 720 and is passed through; `maxHeight` is 4000 | `tool.test.ts` |
| Out-of-range `title`, `html`, `screenshotWidth` are rejected by `HtmlPreviewInput` | `tool.test.ts` |
| `previewDocument` of a `PREVIEW_HTML_MAX`-length `html` decodes with `HtmlCaptureRequest` | `document.test.ts` |
| The CSP meta precedes the agent's html; tokens and reporter are present | `document.test.ts` |
| A `theme` fixes that theme's tokens and `color-scheme` with no media query; no `theme` keeps the `prefers-color-scheme` rule | `document.test.ts` |
| The card's document uses the dark theme while `<html>` has the `dark` class, and is rebuilt light when the class is removed | `preview-card.test.tsx` |
| `PREVIEW_TOKENS` equal the values in `src/renderer/src/index.css` | `document.test.ts` reads the CSS file |
| `turnBlocks` makes a `standsAlone` call its own block; without the predicate the layout is as before | `turn-steps.test.ts` |
| `liveSection` is `undefined` when a standalone call ends the running turn | `turn-steps.test.ts` |
| `isShownPreview` is true for a done, non-error call with decodable input, and false while `state` is `running` with complete input | `preview-card.test.tsx` |
| A subframe navigation to `https://example.com` is refused; `about:srcdoc`, `about:blank` and any main-frame navigation are not | `subframe-navigation.test.ts` |
| `html_preview` registers with `when: isRunScope` | proof only (a thread run lists the tool) |
| A matching view replaces the row; a throwing view falls back to the row; no match keeps the row | `transcript-parts.test.tsx` (new) |
| A restored turn (no `startedAt`) with a matching call draws the view; a live turn lays it outside the steps section | `transcript-parts.test.tsx`, through `MessageView` |
| `isShownPreview` is false for another tool, missing or undecodable input, and `isError: true` | `preview-card.test.tsx` |
| The card renders the sandboxed iframe with the document; a height message sizes it, clamped to 480; a message from another window is ignored; Expand opens the dialog | `preview-card.test.tsx` |

Each `.test.tsx` starts with `// @vitest-environment jsdom`, as `subagent-card.test.tsx` does.
`pnpm typecheck` covers the `tsconfig.web.json` entries.

## Proof (PR 3)

Dev build. An agent in a thread at the fixture is asked to call `html_preview`:

1. A table and a canvas drawn by a script (issue acceptance 1): screenshot of the card, and the
   tool result text.
2. A document that tries `fetch('https://example.com')` and `parent.document` and writes each
   outcome into the page, then sets `location.href = 'https://example.com'` after 1 s
   (acceptance 2): screenshot showing both failed and the card still on the document; `main.log`
   shows `Refused a subframe navigation`.
3. Restart, reopen the thread: screenshot of the same card (acceptance 3).
4. `Expand`: screenshot of the dialog.
5. Light and dark theme: one screenshot of the card each; with dia pinned to the theme opposite
   the OS, the card and the tool result's screenshot side by side.
6. Deny a call at the permission prompt: the default row with its reason, and no card.

## Refinement record

**Applied (round 1)**
- *Correctness* — restored turns call `PartView` directly (`pane.tsx:352-358`), so the view lookup moved into `PartView`.
- *Correctness* — `activityInSteps` (`pane.tsx:605-608`) called `turnBlocks` without the predicate; both callers now use `views.standsAlone`.
- *Correctness* — a 512,000-character `html` plus the wrapper exceeded `HtmlCaptureRequest`'s limit; `html` is now at most `PREVIEW_HTML_MAX` = 500,000.
- *Correctness* — a denied or failed call drew the card and ran the HTML; `isShownPreview` now requires `isError !== true`.
- *Correctness* — the iframe could navigate itself to the network; main now refuses subframe navigation other than `about:srcdoc`.
- *Correctness* — `scrollHeight` cannot report below the viewport; the reporter uses `<html>`'s bounding height.
- *Project rules* — `slots.ts` is in the node project; it imports `ToolCallPart` from `@shared/domain/pane-chat`.
- *Correctness* — no `PLUGIN_API_VERSION` change: an optional parameter is not a context change (`manifest.ts:18-24`, commit `1ac926d8`).
- *Information Hiding* — `useToolCallViews` is the only reader of the slot.
- *Project rules* — `.impeccable/design-full.md` edit covers the streaming row and the "Not collapsed" list.
- *Project rules* — `document.ts` needs no tsconfig entry.
- *Project rules* — JSDoc on every export; log lines in `run` and `host.ts`; `window.captureHtml`, not `ctx.window`.
- *Least astonishment* — `width` renamed `screenshotWidth`; `PreviewCard` renders `null` on a failed decode.
- *Correctness* — citations quoted from the sources the research found (CSP3 §3.3, MDN, CSS Color Adjustment 1 §2.1, `electron.d.ts`), with the parts no document confirms marked for proof.

**Applied (round 2)**
- *Correctness* — `tsconfig.web.json` lists every `.ts` a renderer `.tsx` imports; `document.ts` and `input.ts` are added (the round-1 "no tsconfig entry" note was wrong).
- *Information Hiding* — the renderer imported `tool.ts`, a host module; the schema moved to `input.ts`.
- *Correctness* — `input` arrives before the call runs (`pane-chat.ts:90-95`), so the card ran HTML during a permission prompt; it now needs `state === 'done'`.
- *Project rules* — the hook moved to `hooks/use-tool-call-views.ts` and returns `viewFor`; `PartView` builds the `PluginBoundary` with its required props.
- *Correctness* — the hook is `PartView`'s first statement.
- *Tests* — jsdom pragma; `transcript-parts.test.tsx` is new.
- *Correctness* — `will-frame-navigate` registration point and `isMainFrame` cited.
- *Wording* — the section splits around the card.
- *Design* — the second decode in `PreviewCard` is kept for the types and says so.

**Applied (round 3)**
- *Project rules* — hook imports and JSDoc on `useToolCallViews`.
- *Project rules* — the navigation guard moved to `subframe-navigation.ts` with a test.
- *Tests* — a true case for `isShownPreview`; registration covered by the proof.
- *Correctness* — the streaming label reads `42.0 KB`; a section splits only with steps on both sides.
- *Information Hiding* — `viewFor` returns `{ plugin, component }`; `standsAlone` is defined from it.
- *Project rules* — the `design-full.md` bullet states placement, size, weight, copy and dialog size.
- *Correctness* — `loadURL` cited as `index.ts:172-176`; the guard allows any `about:` URL so an unconfirmed `srcdoc` URL cannot blank the preview.
- *Project rules* — the scope line says this spec records the subframe-navigation refusal.
- *Project rules* — `previewDocument`'s JSDoc states use, not implementation; the JSDoc list is complete.
- *Proof* — the pinned-theme pair and a denied call.

**Rejected (round 1)**
- *Project rules* — a new ADR for `ToolCallViewsSlot`. Rejected: ADR-0092 already places the inline view in a plugin, and dia-chat's other slots (`TurnFootersSlot`, `PanelsSlot`) were added in feature specs, not ADRs. This spec is committed as `docs/designs/html-preview.md`.
- *Correctness* — cap the screenshot's pixel count. Rejected: width 320–1600 and the 4,000 px cap are user decisions, and Claude Code may scale an image down before the model sees it (ADR-0092, More Information).

**Escalated**
- *Correctness* — the user chose `html` at most 512,000 characters; the wrapper needs room under the capture's 512,000-character limit. The user accepted lowering the tool's limit to 500,000 at the gate, keeping PR 2's capture limit.
