# Agent images

Issue: #335. Show the images an agent reads, and the local images it names in its reply, in the transcript. dia re-reads each image from its path and stores no copy.

Skills to invoke before editing: `effect-ts` (schemas, protocol handler, logging), `module-design` (new shared module, new main module), `testing-principles` (every test file), `impeccable` and `shadcn` (`LocalImage`, the strip, the dialog).

## Success criteria

1. After `Read C:/…/shot.png`, the collapsed steps line shows a thumbnail strip with that image, and the expanded `Read` row shows its thumbnail under the row.
2. An MCP tool result with an image whose text names `[Image: source: <path>]` shows that file as a thumbnail. An `html_preview` call in the turn shows no thumbnail; its view draws the screenshot's card instead.
3. `![chart](out/chart.png)` in a reply draws `<pane cwd>/out/chart.png` inline; `![chart](C:/…/chart.png)` and `![chart](<C:/My Files/chart.png>)` draw that file.
4. Clicking a thumbnail or a reply image opens a dialog titled with the path, showing the image.
5. After an app restart, 1–3 still hold.
6. After the file is deleted, its place shows "Image no longer at `<path>`".
7. `![x](C:/…/secrets.txt)` in a reply renders its alt text only, and main answers a direct `dia-image:` request for that file with 403.

## User journey

1. From a sidebar row, the user opens a finished thread. The collapsed steps line shows a strip of the images the agent read.
2. The user clicks a thumbnail. A dialog shows the image at fit size and its path in mono.
3. The user closes the dialog and reads the reply; its `![chart](out/chart.png)` is drawn inline and opens the same dialog on click.

## Data flow

```
dia-claude-code reducer / transcript import  (toolResultImagePaths)
  └─ protocol ToolCallCompleted { …, imagePaths? }          src/host/session/protocol.ts
     └─ dia-run-events recorder → AgentEvents.ToolCallCompleted { …, imagePaths? }   src/shared/domain/agent-event.ts
        └─ run_items payload JSON { …, imagePaths? }         plugins/dia-run-events/store.ts (no migration)
           └─ ToolCallItem { …, imagePaths? } → ToolCallPart / SubagentToolCallPart { …, imagePaths? }   src/shared/domain/pane-chat.ts
              └─ dia-chat: strip on the steps line, thumbnail under ToolCallRow
dia-markdown: ![alt](path) → LocalImage            (baseDirectory from PaneDirectoryContext)
renderer <img src="dia-image://file/?path=…"> → main serveLocalImage → file bytes
```

## Shared: `src/shared/local-image.ts` (platform-neutral)

```ts
/**
 * The MIME type dia serves the image file at `path` as, chosen by its extension case-insensitively;
 * `undefined` when the extension is not an image dia shows (png, jpg, jpeg, gif, webp, svg).
 */
export const imageMimeType = (path: string): string | undefined

/** True when dia shows the file at `path` as an image: `imageMimeType(path) !== undefined`. */
export const isImagePath = (path: string): boolean

/**
 * True for a Windows drive path (`C:\x`, `C:/x`) or a POSIX path (`/x`). A UNC path (`\\host\share`,
 * `//host/share`) is not absolute here, so dia never opens a network share from an agent's text.
 */
export const isAbsolutePath = (path: string): boolean

/**
 * The absolute path `reference` names: `reference` itself when absolute; for a `file:` URL, its
 * decoded path (`file:///C:/My%20Files/x.png` gives `C:/My Files/x.png`); otherwise `reference`
 * joined to `directory` with `/`. Returns `undefined` when the result is not an absolute path by
 * {@link isAbsolutePath}, and for a `file:` URL with a host other than empty or `localhost`
 * (`file://host/share/x.png` names a network share).
 */
export const resolveLocalPath = (directory: string, reference: string): string | undefined

/** The URL the renderer's `<img>` loads `path` from; {@link localImagePathOf} is its inverse. */
export const localImageUrl = (path: string): string

/** The absolute image path a {@link localImageUrl} URL names; `undefined` for any other URL. */
export const localImagePathOf = (url: string): string | undefined
```

- `localImagePathOf` returns a path only when `isAbsolutePath` and `isImagePath` both hold for it.
- Both directions of the URL format, and the extension-to-MIME table, live in this one module.
- Shipped plugins cannot import `src/` at runtime. `src/host/plugin-api.ts` re-exports `isImagePath` for `dia-claude-code` (`@dia/plugin`); `src/renderer/src/plugin-api.ts` re-exports `isImagePath` and `resolveLocalPath` for `dia-markdown` (`@dia/renderer-plugin`). `plugin-modules.test.ts` covers the loader's resolve hook for every `@dia/plugin` export; no test names this one.
- The module parses `file:` and `dia-image:` URLs with regular expressions, not the `URL` global: `tsconfig.shared.json` compiles `src/shared` with `lib: ["ES2022"]` and no DOM or Node types, where `URL` is undeclared. A malformed `%` escape gives `undefined`.

## Main: `src/main/local-image-protocol.ts`

```ts
/** The scheme `localImageUrl` builds; register it with `protocol.registerSchemesAsPrivileged` before `ready`. */
export const LOCAL_IMAGE_SCHEME = 'dia-image'

/**
 * Answers a `dia-image:` request with the file's bytes and the `Content-Type` of its extension;
 * 404 when the file is missing or unreadable; 403, logged as a warning, when the URL names no
 * absolute image path or the request's `initiatorOrigin` is not one of `rendererOrigins`. Run the
 * returned effect with a `FileSystem` from the handler passed to `protocol.handle`.
 */
export const serveLocalImage = (rendererOrigins: ReadonlyArray<string>) =>
  (request: LocalImageRequest): Effect.Effect<Response, never, FileSystem.FileSystem>
```

- `index.ts` adds `{ scheme: 'dia-image', privileges: { standard: true, secure: true } }` to the existing single `registerSchemesAsPrivileged` call (Electron allows one call: https://www.electronjs.org/docs/latest/api/protocol, `protocol.registerSchemesAsPrivileged`; the installed `electron.d.ts` does not repeat it), and after `ready` calls `protocol.handle(LOCAL_IMAGE_SCHEME, (request) => runFileRequest(serveImage(request)))` next to `serveRenderer`. `runFileRequest` provides `NodeFileSystem.layer` and, like `runLog`, switches to the logger runtime once it starts. `allowedOrigins` is the existing list at `src/main/index.ts:97-100`.
- The handler reads the file with Effect's `FileSystem.readFile`, so main's Effect diagnostics (`nodeBuiltinImport`, `asyncFunction`) pass. A failed read maps to 404. It returns `new Response(body, { status: 200, headers: { 'Content-Type': <by extension>, 'Cache-Control': 'no-store' } })`, so a changed file shows its current content. The `Content-Type` is `imageMimeType(path)`.
- Each 403 logs `Effect.logWarning('Refused a local image request', { url, reason })`; a 404 logs at debug.
- SVG is drawn only by `<img>`, which runs no script in it.
- Unverified, checked by the dev and packaged proof runs, because the Electron docs state neither:
  - that an `<img>` on `http://localhost` (dev) and on `dia://app` (packaged) loads a `dia-image:` URL with these privileges;
  - that `request.initiatorOrigin` for an `<img>` load is exactly `dia://app` (packaged) or the dev server origin. `electron.d.ts:12202-12208` documents the field as the issuing origin, `null` for an opaque origin and absent for a browser-initiated request, and says to prefer it when deciding whether to serve; the exact value for these loads is checked by the proof runs.

## Adapter: `plugins/dia-claude-code/tool-result-images.ts`

```ts
/**
 * The paths of the image files a tool result showed; empty when it showed none or does not name
 * them. Only paths that `isImagePath` accepts are returned.
 */
export const toolResultImagePaths = (
  toolName: string,
  input: JsonRecord,
  content: string | ReadonlyArray<{ readonly type: string; readonly text?: string }> | undefined
): ReadonlyArray<string>
```

- `content` is the type `flattenToolResultContent` (`reducer.ts:69`) already reads; the transcript schema decodes the same shape.

- `Read` with an image block names `input.file_path`. Any other tool names each `[Image: source: <path>]` text block in its result.
- `Read` of a PDF or a notebook also returns image blocks; `isImagePath` excludes those paths.
- `[Image: source: <path>]` is Claude Code behaviour with no documentation (observed in the #295 proof run). A result without it names no path, and the call shows no thumbnail.
- `completeToolCall`'s `ToolCallResult` gains an optional `imagePaths`. `reducer.ts` passes `imagePaths: toolResultImagePaths(pending.name, pending.input, block.content)` from the `tool_result` caller (`reducer.ts:661`) only, when `pending` is defined; the other callers (`:385`, `:414`, `:729`) have no result content. `transcript.ts` computes it from the matching `ToolCallStart`. Each puts it on its `ToolCallCompleted`, so a live turn and an imported transcript give the same paths. `imagePaths` is left out when empty.

## Schemas

- `src/host/session/protocol.ts` `ToolCallCompleted`, `src/shared/domain/agent-event.ts` `ToolCallCompleted` and `ToolCallItem`, and `toolCallFields` in `src/shared/domain/pane-chat.ts` gain `imagePaths: Schema.optional(Schema.Array(Schema.String))`.
- The recorder copies it (`recorder.ts:489-496`). `itemWriteOf` in `store.ts` adds `...(event.imagePaths !== undefined ? { imagePaths: event.imagePaths } : {})` to the `ToolCallCompleted` payload; `itemFromRow` needs no change, because it spreads the payload into `decodeItem`.
- `pane-chat.ts` copies it in both places a part is built: `completedCall` (live fold, line 554) and `partOfItem` (stored items, line 304).
- `PROTOCOL_VERSION` 0.0.38 → 0.0.39.
- Turns recorded before this change have no `imagePaths` and show no thumbnails.

## Renderer component: `src/renderer/src/components/local-image.tsx`, exported from `plugin-api.ts`

```ts
/**
 * An image file on the user's disk at the absolute `path`. `size` is `thumbnail` (64 px tall) or
 * `inline` (at most 480 px wide and 320 px tall). Clicking it opens a dialog titled with `path`
 * that shows the image at fit size. When the image cannot be loaded, for any reason, it shows
 * "Image no longer at <path>" in mono instead.
 */
export function LocalImage(props: { path: string; alt?: string; size: 'thumbnail' | 'inline' }): React.JSX.Element
```

- The `size` classes come from a `cva` with `thumbnail` and `inline` variants.
- The trigger is a `button` with `aria-label` "Open <alt or file name>"; the image has `loading="lazy"` and `decoding="async"`.
- The dialog reuses `Dialog`/`DialogContent` at the `html_preview` Expand size, with the path in `DialogTitle` in mono.
- Logs `Effect.logDebug('Local image failed to load', { path })` once on error.

## dia-chat

- `plugins/dia-chat/pane-directory.ts` exports `PaneDirectoryContext`, JSDoc: "The working directory of the pane whose transcript renders below, `''` outside a pane. Read it to resolve a relative path an agent named." `MessageView` provides its `cwd` prop around each turn, so a live pane, an archived transcript and the subagent cards in a turn read it. The Subagents panel is a separate right-panel slot: `SubagentsPanel` finds its pane's `cwd` in the workspace with `tabOf` and provides it around the subagent's detail.
- dia-chat's `Markdown` (`plugins/dia-chat/markdown.tsx`) reads it and passes it as `baseDirectory`.
- `ToolCallRow`: a done part with `imagePaths` shows one `LocalImage size="thumbnail"` per distinct path under the row, outside the output disclosure, so it is visible when the steps are expanded without opening the output.
- `StepsSection`: a row of `LocalImage size="thumbnail"` for every distinct `imagePaths` entry of the section's finished tool calls, in order, rendered in the wrapper `div` after the `details` (a closed `details` hides every child except its `summary`). The wrapper gets `group/steps-wrap` and the strip gets `group-has-[>details[open]]/steps-wrap:hidden`, which matches only the wrapper's direct `details` child, not a tool-output `details` inside the section (`transcript-parts.tsx:56`, `:70`). Tailwind's parse of nested brackets in this arbitrary value is unverified; a test asserts the class and the proof run checks the strip after opening and closing a nested output, so the strip shows only while the section is closed and no React state is kept. Each row shows its own thumbnails while the section is open.
- The strip shows at most 8 thumbnails, then the plain text `+N` (not clickable).
- At turn level, a call that a `ToolCallViewsSlot` view draws (`html_preview`) stands outside the steps and is drawn by its view, so it gets neither a strip entry nor a row thumbnail. Inside a subagent's steps, every call is a row, so a subagent's `html_preview` row shows its screenshot as a thumbnail.

## dia-markdown

- `MarkdownProps` gains `baseDirectory?: string`.
- `urlTransform(url, kind, defaultUrl)` reads the raw `url` (its first argument), because `defaultUrl` is already `''` for `C:/x.png` and `file:` URLs (`sanitizeUrl` in `@tanstack/markdown/dist/utils.js` blanks every scheme except `http`, `https`, `mailto`, `tel`). For an image it returns `url` when remote `http(s)`, otherwise `resolveLocalPath(baseDirectory, url)` when that is an image path, otherwise `null` as today.
- A path with spaces must be written `![x](<C:/My Files/x.png>)`; `parseDestination` rejects an unbracketed destination with a space.
- `urlTransform` is built per `baseDirectory` with `useMemo` in the memoised `Markdown`; `components` stays module-level, because the `src` it receives is already resolved.
- `img` renders `RemoteImage` for an `http(s)` `src` and `LocalImage size="inline"` for any other `src`.

## ADR

- New `docs/adr/0093-local-image-protocol.md`: a second privileged scheme `dia-image:` serves image files from absolute local paths to the renderer, refusing non-image extensions, UNC paths and other origins (Electron security checklist §18). Added to `docs/adr/README.md`.

## Docs

- `docs/reasoning/2026-10-28-untrusted-markdown-urls.md`: replace "Markdown images need an absolute `http(s)` URL" with the local-image rule. In `docs/REASONING.md:62` change only that last clause.
- `.impeccable/design-full.md`: add "Agent images" to the Turn steps section.
- A new reasoning entry if the dev-origin `<img>` load needs a privilege the docs do not state.

## Tests

| Criterion | Test |
| --- | --- |
| `imageMimeType` per extension and case, `isAbsolutePath` (UNC `\\host\share` and `//host/share` → false), `resolveLocalPath` (`file:///C:/My%20Files/x.png` → `C:/My Files/x.png`, `file://host/share/x.png` → `undefined`), URL round trip incl. spaces, `#`, `%` | `src/shared/local-image.test.ts` |
| 403 for a non-image, a relative path, a UNC path and a foreign or missing origin; 404 for a missing file; bytes and `Content-Type` for a png | `src/main/local-image-protocol.test.ts` with a temp file |
| Read with an image block → `[file_path]`; Read of a `.pdf` with image blocks → `[]`; MCP image + source text → `[path]`; no image block → `[]` | `plugins/dia-claude-code/tool-result-images.test.ts` |
| Live and transcript-import completions carry `imagePaths` | `reducer.test.ts`, `transcript.test.ts` |
| `imagePaths` survives store → item → part, via `partOfItem` and via `completedCall` | `store.test.ts`, `pane-chat.test.ts` |
| Strip while collapsed, row thumbnails while open, none for a view-drawn call | `steps-section.test.tsx`, `transcript-parts.test.tsx` |
| Relative (with `baseDirectory`), absolute, `<…>` with spaces and `file:` local images render `LocalImage`; `.txt` renders alt text only; a relative image in a reply or in the Subagents panel resolves against the pane `cwd` | `markdown-view.test.tsx`, `transcript-parts.test.tsx`, `subagents-panel.test.tsx` |
| Load error shows the message; click opens the dialog titled with the path | `local-image.test.tsx` |
| Dev and packaged `<img>` loading, `initiatorOrigin`, restart, deleted file | proof run |

## Refinement Record

### Round 1

| # | Tag | Finding | Outcome |
| --- | --- | --- | --- |
| B1 | blocker | UNC paths counted as absolute; opening `\\host\share` from an agent's text sends the user's NTLM hash. | Applied: `isAbsolutePath` excludes UNC; 403 test added. |
| B2 | blocker | `urlTransform`'s `defaultUrl` is `''` for `C:/` and `file:` (verified `sanitizeUrl`, `inline.js:104`); paths with spaces need `<…>`. | Applied: read raw `url`; `file:` handled in `resolveLocalPath`; `<…>` noted; `img` branches on `http(s)`. |
| M3 | major | `imagePaths` must be copied in both `completedCall` and `partOfItem` (verified lines 554, 304). | Applied, with tests for both. |
| M4 | major | `Markdown` had no route to the pane `cwd`; subagent cards render Markdown too. | Applied: `PaneDirectoryContext`, subagent-card test. |
| M5 | major | A new privileged scheme is an architecture decision needing an ADR. | Applied: ADR-0093. |
| M6 | major | Reuse `allowedOrigins` (verified `index.ts:97-100`); `initiatorOrigin` value unverified. | Applied. |
| M7 | major | Read of a PDF or notebook yields image blocks. | Applied: filter by `isImagePath`; test added. |
| m8 | minor | Log parameter; rejected fetch → 404; explicit `Response`. | Applied. |
| m9 | minor | JSDoc for `localImageUrl` and `toolResultImagePaths` described implementation. | Applied. |
| m10 | minor | Criterion 7 wording. | Applied. |
| m11 | minor | `LocalImage` shows the message for any load failure. | Applied. |
| m12 | minor | List required skills. | Applied. |
| m13 | minor | Reasoning index changes one clause; subagent `html_preview`. | Applied: one clause; exclusion stated as turn level, subagent rows show the thumbnail. |

### Round 2

| # | Tag | Finding | Outcome |
| --- | --- | --- | --- |
| B1 | blocker | `file://host/share/x.png` reopens the UNC hole; `file:///C:/x` gives `/C:/x`. | Applied: host must be empty or `localhost`; drive slash stripped; tests added. |
| M1 | major | Shipped plugins cannot import `src/shared` values (verified: no non-type `@shared` import in dia-claude-code or dia-markdown). | Applied: re-export through both `plugin-api.ts` files. |
| M2 | major | Information Hiding: image types split across shared and main. | Applied: `imageMimeType` in shared owns the table. |
| M3 | major | `src/renderer/CLAUDE.md:19` requires `cva` for prop variants. | Applied. |
| M4 | major | A closed `details` hides non-summary children; uncontrolled `details` (`steps-section.tsx:72`). | Applied: strip after `details`, hidden by `group-has-[details[open]]`; `+N` plain text. |
| m1 | minor | `ToolResultContent` does not exist; `ToolCallResult` change unstated. | Applied. |
| m2 | minor | `itemWriteOf` builds the payload field by field. | Applied. |
| m3 | minor | `PaneDirectoryContext` JSDoc; memoised `Markdown`. | Applied. |

### Round 3

| # | Tag | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | blocker | `net.fetch` takes `string \| Request`; `pathToFileURL` returns `URL` (verified `index.ts:92` uses `.toString()`). | Applied. |
| 2 | blocker | `has-[details[open]]` matches a nested open tool-output `details`, hiding the strip while the section is closed. | Applied: `has-[>details[open]]`; nested-bracket parse marked unverified and tested. |
| 3 | major | `initiatorOrigin` semantics are documented in `electron.d.ts:12202-12208`; only the exact value is unverified. | Applied. |
| 4 | minor | `docs/api/protocol.md` is not in the repo. | Applied: cite the Electron protocol API page instead. |
| 5 | minor | Name the one `completeToolCall` caller with result content (verified `reducer.ts:661`). | Applied. |

Rounds ended: budget of 3 spent. No finding was rejected or escalated.
