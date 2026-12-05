# dia-files: the File panel

PR 2 of the #336 stack (`feat/file-panel`, on `feat/shiki-highlight`, PR #340). PR 3 (`feat/file-links`) turns paths in replies into links that call `openFile`.

## Name and purpose

`dia-files` shows one file, read-only, in a pane's right panel: text with line numbers and syntax highlighting, Markdown rendered or as source, or an image, with the file's path, size and a Reveal in File Explorer action. To support it, `dia-highlight` gains a highlighted document that grows as text is appended, and moves all tokenizing into a Web Worker.

**Goals**

| # | Criterion | Observed by |
| --- | --- | --- |
| S6 | `openFile(paneId, path, line?)` opens the pane's right panel on File. A relative `path` resolves against the pane's directory. `line` scrolls to that line and marks it. | test + app |
| S7 | A 50,000-line file opens with fewer than 200 line elements in the DOM, and its first lines show before the whole file has arrived. Checked in the packaged build, which serves the renderer from the `dia://app` scheme (`src/main/index.ts:77-83`); module-worker loading from that scheme is unverified until then. | test + app |
| S8 | A `.md` file shows rendered by default; Source shows its highlighted text. | test + app |
| S9 | A `.png` shows as an image. A file whose first chunk (at most 64 KB) holds a NUL byte shows "Binary file, not shown". A file over 50 MB shows "File is N MB; dia shows files up to 50 MB". A missing file shows "File no longer at <path>". | test |
| S10 | Reveal in File Explorer opens the file's folder with the file selected. | app |

**Non-goals:** path detection in replies (PR 3); PDF and Office files (#339); an "Open in panel" action in the image dialog; reloading when the file changes on disk; editing; more than one file per pane; NUL bytes after the first chunk (the file is shown as text); lines past the browser's maximum element height (Chromium's limit is about 33.5 million px, unverified: about 1.6 million lines at 20 px per row) cannot be scrolled to.

## Ownership

| Module | Owns | Does not own |
| --- | --- | --- |
| `dia-files` host | reading a file from disk: existence, kind (text or image), size cap, binary detection, UTF-8 decoding, 64 KB chunks | where the path came from, how the file is drawn |
| `dia-files` renderer | which file each pane shows, resolving a relative path against the pane's directory, the File panel and its states, Rendered/Source for Markdown | tokenizing, Markdown parsing, image serving |
| `dia-highlight` | Shiki, the worker, tokenizing growing code and growing documents, the line-splitting rule, the 2,000,000-character highlight limit, drawing a highlighted line | where text comes from |
| main process | `revealPath` (showing a file or directory in the system file manager) | — |

## Interface

### Build and dependencies

- New dependencies: `@effect/platform-browser` 4.0.6 (peer `effect ^4.0.6`) and `@tanstack/react-virtual` 3.x.
- `electron.vite.config.ts`: the renderer block gains `worker: { format: 'es' }`, because Vite's worker format defaults to `'iife'` (`vite/dist/node/index.d.ts:3616`) and the worker loads Shiki languages through dynamic `import()`. The worker's import graph imports no `@dia-plugin/*` specifier, no `@dia/plugin` and no React, because `diaPluginExports` and the renderer plugins do not apply to worker bundles.

### `plugins/dia-files/plugin.json`

```json
{ "name": "dia-files", "api": "0.0.51", "category": "feature", "host": "host.ts", "renderer": "renderer.ts", "load": "eager", "exports": ["files.ts"] }
```

### `plugins/dia-files/files.ts` (exported)

```ts
/** What `dia-files` provides to other plugins. */
export interface Files {
  /**
   * Shows the file at `path` in the File panel of pane `paneId` and opens that pane's right panel on
   * it, replacing the file shown before. `path` is absolute, or relative to the pane's directory.
   * `line` (1-based) scrolls the file to that line and marks it once the line has arrived.
   */
  readonly openFile: (paneId: PaneId, path: string, line?: number) => void
}

/** The service key `dia-files` provides; read it with `useProvided(FilesKey)`. It is `undefined` while `dia-files` is not loaded. */
export const FilesKey = ServiceKey.make('files', isFiles)
```

`isFiles` is defined next to `FilesKey` with `Predicate.hasProperty` and `Predicate.isFunction`, as `highlight.ts` defines `isHighlight`.

### `plugins/dia-files/calls.ts` (internal to dia-files)

```ts
/** An absolute local path as `isAbsolutePath` defines it; a relative or UNC path fails to decode. */
export const AbsolutePath = Schema.String.check(Schema.makeFilter(isAbsolutePath, { title: 'an absolute local path' }))

/** First part of a `ReadFile` stream: the file's `size` in bytes and whether it is `text` or an `image`. */
export const FileHeader = Schema.TaggedStruct('FileHeader', {
  size: Schema.Number,
  kind: Schema.Literals(['text', 'image'])
})
/** A part of a text file's content, as decoded text. */
export const FileText = Schema.TaggedStruct('FileText', { text: Schema.String })
/** One value of a `ReadFile` stream. */
export const FilePart = Schema.Union([FileHeader, FileText])
/** One value of a `ReadFile` stream, decoded. */
export type FilePart = typeof FilePart.Type

/** No file exists at the path. */
export class FileNotFound extends Schema.TaggedError<FileNotFound>()('FileNotFound', {}) {}
/** The path is a directory or another non-file. */
export class NotAFile extends Schema.TaggedError<NotAFile>()('NotAFile', {}) {}
/** The file's `size` exceeds 50,000,000 bytes. */
export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()('FileTooLarge', { size: Schema.Number }) {}
/** The file's first chunk holds a NUL byte. */
export class FileIsBinary extends Schema.TaggedError<FileIsBinary>()('FileIsBinary', {}) {}
/** The file could not be read for another reason; `message` says why. */
export class FileUnreadable extends Schema.TaggedError<FileUnreadable>()('FileUnreadable', { message: Schema.String }) {}
/** Every reason `ReadFile` fails. */
export const FileUnavailable = Schema.Union([FileNotFound, NotAFile, FileTooLarge, FileIsBinary, FileUnreadable])
/** Every reason `ReadFile` fails, decoded. */
export type FileUnavailable = typeof FileUnavailable.Type

/**
 * Reads the file at `path`. The stream emits exactly one `FileHeader` first. For an image it then
 * ends: the renderer loads the image through `dia-image:`. For text it then emits `FileText` parts
 * whose texts, concatenated, are the file decoded as UTF-8 (invalid bytes become U+FFFD).
 */
export const ReadFile = Rpc.make('ReadFile', { payload: { path: AbsolutePath }, success: FilePart, error: FileUnavailable, stream: true })
```

### `plugins/dia-highlight/tokens.ts` (new; imports only `effect`)

```ts
/** A highlighted token: its text, and the inline style that holds its light and dark colours. */
export const Token = Schema.Struct({ content: Schema.String, style: Schema.Record(Schema.String, Schema.String) })
export type Token = typeof Token.Type
/** One line of tokens, without its newline. */
export const Line = Schema.Array(Token)
export type Line = typeof Line.Type
/** Splits text into lines on `\n` or `\r\n`, the rule Shiki's tokenizer uses, so a line's text has no line ending. The one line rule of dia-highlight. */
export const splitLines = (text: string): ReadonlyArray<string> => text.split(/\r?\n/)
```

A part that ends in `\r` leaves that `\r` at the end of the last line until the next part arrives.

`drawn-lines.ts` (new; imports only `tokens.ts`) holds `Tokenized`, `EMPTY_TOKENIZED` and `linesToDraw`, moved from `line-tokenizer.ts`, because `line-tokenizer.ts` statically imports `@shikijs/stream` and `shiki-highlighter.ts` (`line-tokenizer.ts:1-4`) and must not enter the main-thread bundle. `code-block.tsx`, `highlight-document.ts` and `tokenizer-rpcs.ts` import `drawn-lines.ts`, and `linesToDraw` there splits with `splitLines` instead of `.split('\n')` (`line-tokenizer.ts:131`); `line-tokenizer.ts` is imported only by `tokenizer-worker.ts` and its own test. `highlight.ts` re-exports `Token` and `Line`.

### `plugins/dia-highlight/highlight.ts` (extended)

```ts
/** One line of a `HighlightDocument`: its text, and its tokens once highlighted. */
export interface DocumentLine {
  readonly text: string
  /** `undefined` while the line is not highlighted yet, or lies past the highlight limit. */
  readonly tokens: Line | undefined
}

/**
 * A document of code that grows by appending, highlighted line by line in the background. Lines
 * that start before character 2,000,000 are highlighted; lines after them stay plain. Create one per shown file with
 * `Highlight.openDocument`, and `close` it when the file is no longer shown.
 */
export interface HighlightDocument {
  /** Adds `text` to the end of the document. Its lines are readable at once; their tokens follow. */
  readonly append: (text: string) => void
  /** Marks the text complete, so the last line, which no newline finished, is highlighted too. */
  readonly finish: () => void
  /** Ends highlighting and releases the worker's state for this document. Further calls do nothing. */
  readonly close: () => void
  /**
   * Calls `listener` after changes to the lines or tokens, at most once per animation frame; returns
   * the unsubscribe function. `subscribe` and `version` are stable references, safe to pass to
   * `useSyncExternalStore`.
   */
  readonly subscribe: (listener: () => void) => () => void
  /** A number that changes only when the lines or tokens change. */
  readonly version: () => number
  readonly lineCount: () => number
  /**
   * Line `index` (0-based, below `lineCount()`). The last line is the text after the last line
   * ending, possibly empty. Returns the same object until that line's text or tokens change.
   */
  readonly line: (index: number) => DocumentLine
}

/** Props of `CodeLine`, one numbered line drawn the way `CodeBlock` draws its lines. */
export interface CodeLineProps {
  readonly line: DocumentLine
  readonly number: number
  readonly mark?: LineMark
}

/** What `dia-highlight` provides: `CodeBlock`, `CodeLine` and `openDocument`. */
export interface Highlight {
  readonly CodeBlock: ComponentType<CodeBlockProps>
  /**
   * Draws one numbered line as one `[data-line]` element carrying `data-mark`; with no tokens it
   * draws the text plain. Draw it inside an element with the `dia-code` class, as `CodeBlock` does;
   * that class styles the gutter and marks. Inside a `.dia-code[data-nowrap]` ancestor the line does
   * not wrap.
   */
  readonly CodeLine: ComponentType<CodeLineProps>
  /**
   * A new empty document for the file at `path`. dia-highlight chooses the language from the
   * path's extension; an unknown extension draws plain.
   */
  readonly openDocument: (path: string) => HighlightDocument
}
```

`docs/designs/dia-highlight.md` reserved the name `Line` for the line component; it is named `CodeLine` because `Line` is the token-array type.

### main and renderer: `revealPath`

- `window.dia.revealPath(path)` shows `path` in the system file manager with `shell.showItemInFolder(resolve(path))` (`node:path`, so `F:\Dev\x/src/a.ts` from `resolveLocalPath` gets one separator kind; mixed separators in `showItemInFolder` are unverified): a directory is shown selected in its parent, a file is shown selected in its folder. It does nothing for a path that does not exist.
- The parameter is renamed `directory` → `path` in `src/shared/ipc/contract.ts` (its doc comments at lines 54 and 956 change), `src/preload/index.ts` and `src/main/ipc/window-ipc.ts`; `wireRevealPath`'s JSDoc changes, and its warning becomes "Did not reveal a path that does not exist".
- `src/renderer/src/lib/actions.ts` gains `revealPath(path: string): Promise<void>` (`window.dia.revealPath(path)`), exported from `plugin-api.ts`. `revealProject` calls it and keeps its name.

## Key data structures

- `ShownFile { path: string; line: number | undefined; request: number }` per pane, in `shown-files.ts`. `request` increases on every `openFile`, so opening the same path and line again scrolls again.
- Renderer file state, one per File panel (`hooks/use-file.ts`), built through its constructors:
  ```ts
  /** What the File panel knows about the file it reads. */
  export type FileState = Data.TaggedEnum<{
    Loading: Record<never, never>
    Image: { readonly size: number }
    Text: { readonly size: number; readonly lines: FileLines; readonly text: string | undefined; readonly complete: boolean }
    Unavailable: { readonly reason: FileUnavailable }
  }>
  /** Constructors and matchers for `FileState`. */
  export const FileState = Data.taggedEnum<FileState>()
  ```
  - `lines` is a `HighlightDocument` when `Highlight` is provided, otherwise a `PlainLines` (`plain-lines.ts`, dia-files): an appendable line list with the same read members (`lineCount`, `line`, `subscribe`, `version`) that re-splits only its last line plus each new part on `\r?\n`. `FileLines` is that shared read shape, `Pick<HighlightDocument, 'subscribe' | 'version' | 'lineCount' | 'line'>`, declared in `plain-lines.ts`; `PlainLines` implements `HighlightDocument` with `finish` and `close` that do nothing.
  - `text` is kept only for a `.md`/`.markdown` file whose header `size` is at most 1,000,000 (for Rendered); otherwise it is `undefined`.
- A path that cannot be resolved (a relative path with no pane directory, or a path `resolveLocalPath` refuses: UNC, another scheme) is decided in `FilePanel`, which then does not call `useFile` with it.

## Internal decomposition

### dia-files host

- `read-file.ts`: `readFile(fs: FileSystem.FileSystem, path: string): Stream<FilePart, FileUnavailable>`. It takes the service as an argument because a `ctx.serve` handler returns a stream with no requirements (`src/shared/plugin/api.ts:277-279`).
  1. `fs.stat(path)`: `NotFound` → `FileNotFound`; not `File` → `NotAFile`; other error → `FileUnreadable`. `File.Info.size` is a `bigint` `ByteSize`, so `const size = Number(info.size)` is the value compared and sent. `size > 50_000_000` → `FileTooLarge { size }`.
  2. `isImagePath(path)` → emit `FileHeader { size, kind: 'image' }` and end.
  3. `fs.stream(path, { chunkSize: 64 * 1024, bytesToRead: size })`, so a file that grows during the read is read only up to the size in its header. The first chunk is checked for a `0x00` byte before anything is emitted: a NUL fails the stream with `FileIsBinary`, so a binary file emits no header. Otherwise `FileHeader { size, kind: 'text' }` is emitted, then the text. Each chunk is decoded with one `TextDecoder('utf-8')` using `{ stream: true }`, and a final `decode()` flushes it. Empty decoded strings are not emitted.
  - Logs: `logDebug` on start with path and size, `logWarning` on `FileUnreadable`.
- `host.ts`: in setup, `const fs = yield* FileSystem.FileSystem` (with `NodeServices.layer` provided to the setup, as `plugins/dia-claude-code/host.ts:45` does), then `yield* ctx.serve(ReadFile, ({ path }) => readFile(fs, path))`.

### dia-files renderer

- `shown-files.ts`: the per-pane `ShownFile` store: `show(paneId, path, line)`, `subscribe`, `get(paneId)`.
- `hooks/use-shown-file.ts`: `useShownFile(shownFiles, paneId)` via `useSyncExternalStore`. `renderer.ts` creates one `ShownFiles` with `makeShownFiles()` and passes it to `FilePanel` as a prop.
- `renderer.ts`: provides `FilesKey` with `openFile = (paneId, path, line) => { show(paneId, path, line); openRightPanel(paneId, FILE_PANEL) }`; a `line` that is not a positive integer is dropped, and adds `{ id: 'file', order: 70, title: 'File', component: FilePanel }` to `PanelsSlot`. `FILE_PANEL = { plugin: 'dia-files', id: 'file' }`.
- `hooks/use-file.ts`: `useFile(path: string | undefined): FileState`.
  - Follows `ReadFile` with `followHost`.
  - On the `FileHeader` of a text file it opens a `HighlightDocument` with `highlight.openDocument(path)`, and appends each `FileText`.
  - Before `HighlightKey` is provided, it appends each part to a `PlainLines`. `HighlightKey` arriving later restarts the read of the open file, which is then highlighted.
  - The document or `PlainLines` is created inside the effect that follows `ReadFile` and closed in its cleanup, so a StrictMode remount or a path change starts a fresh one.
  - When the stream completes it sets `complete` and calls `document.finish()`.
  - On `None` (the host stopped serving; `followHost` resubscribes and the stream starts again at the header) it closes the open document, clears `text` and sets `Loading`.
  - A `FileText` before the `FileHeader`, or a second `FileHeader`, is a protocol error: it logs `logWarning` and ignores the part.
  - A failure that is not a `FileUnavailable` (`PluginCallInvalid`) is logged with `logWarning` and shown as `Unavailable { FileUnreadable { message } }`.
  - It closes the document when the path changes or the panel unmounts.
- `file-panel.tsx`: `FilePanel({ paneId, shownFiles })`. Resolves the shown path against the pane's `cwd` (`useWorkspace`, `tabOf`, `resolveLocalPath`). Header: the path as given, the size (`formatByteSize`, added beside `formatMegabytes` in `src/shared/plugin/manifest.ts`, re-exported from `@dia/renderer-plugin` and also used by dia-chat's `formatInputSize`), a Reveal in File Explorer button calling `actions.revealPath(absolute)` from `@dia/renderer-plugin`. Body by state:
  - no shown file: "No file open."
  - `Loading`: nothing until `Duration.millis(150)`, then "Loading…".
  - `Image`: `<LocalImage path={absolute} size="panel" />` (a new `panel` value in both `cva` variant tables of `local-image.tsx`, fitting the panel width).
  - `Text`, `.md`/`.markdown` up to 1,000,000 bytes: a Rendered/Source toggle (shadcn `ToggleGroup`, `src/renderer/src/components/ui/toggle-group.tsx`), Rendered by default, Source when the shown file has a `line`. Rendered draws `MarkdownKey`'s component with `content={text}` and `baseDirectory` = the file's directory; Source draws `FileTextView`. A larger `.md` opens in Source with the toggle hidden.
  - `Text`, other: `FileTextView`.
  - `Unavailable`: `FileNotFound` → "File no longer at <path>"; `FileTooLarge` → "File is N MB; dia shows files up to 50 MB", N = `Math.ceil(size / 1_000_000)`, so 50,000,001 bytes reads 51, not `formatMegabytes`' "50.0"; `FileIsBinary` → "Binary file, not shown"; `NotAFile` → "<path> is not a file"; `FileUnreadable` → "Could not read <path>: <message>".
  - a path that cannot be resolved: "Cannot open <path>".
- `file-text-view.tsx`: `FileTextView({ lines, complete, line, request })`, where `lines` is a `FileLines`, starting with `'use no memo'`: React Compiler runs on the renderer build (`electron.vite.config.ts`), and memoising the object `useVirtualizer` returns is reported to stop updates (unverified; checked in the app by scrolling a long file).
  - Structure: `<div ref={scrollRef} className="h-full overflow-auto"><pre className="dia-code relative" data-nowrap style={{ height: virtualizer.getTotalSize() }}>…</pre></div>`. `getScrollElement` returns the outer `div`.
  - A `useVirtualizer` over `lines.lineCount()` rows, `overscan: 20`, `estimateSize: () => ROW_HEIGHT`. `ROW_HEIGHT = 20` is exported from `file-text-view.tsx`; it is a constant, not read from computed style, because `.dia-code` sets no `line-height` (`index.css:374`) and `getComputedStyle` returns `"normal"` in Chromium and `""` in jsdom.
  - Each row is `<div style={{ position: 'absolute', top: 0, left: 0, width: 'max-content', minWidth: '100%', height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}>` drawing `highlight.CodeLine`.
  - `src/renderer/src/index.css` gains `.dia-code[data-nowrap] { line-height: 20px }` and `.dia-code[data-nowrap] [data-line] { display: block; white-space: pre; overflow-wrap: normal; width: max-content; min-width: 100% }`, so a row is 20 px tall, never wraps, and the view scrolls horizontally. The `pre` sets `--line-digits` to the number of digits in the line count, and the gutter width and the line's left padding are computed from it, so line 50,000's number fits.
  - When `line` is set and `lineCount() >= line`, it calls `scrollToIndex(line - 1, { align: 'center' })` once per `request`; that row gets `mark="highlighted"`. When the file is `complete` and `lineCount() < line`, it scrolls to the last line and marks nothing.

### dia-highlight

- `tokenizer-rpcs.ts`: the worker contract (`RpcGroup`), and `export type TokenizerClient = RpcClient.RpcClient<RpcGroup.Rpcs<typeof TokenizerRpcs>>`.
  - `Ready() → void`, error `TokenizerLoadFailed { message: Schema.String }` (a `Schema.TaggedError` in `tokenizer-rpcs.ts`). The worker answers `Ready` after its Shiki load attempt, and maps a `ShikiLoadFailed` (a `Data.TaggedError` whose `cause` cannot be JSON-encoded) to `TokenizerLoadFailed` with the cause's message.
  - `SyncCode({ id, language, from, text, knownLines }) → CodeTokens { reset, covered, lines, tail }`. `language` is a string, `''` for none. The worker keeps, per `id`, a `LineTokenizer` and the last `Tokenized` it returned (`previous`). `from` is the length in characters of the client's finished text, line endings included. The worker computes `code = previous.covered.slice(0, from) + text` (an `id` it does not hold has `previous = EMPTY_TOKENIZED`; the client then sent `from: 0`, see `code-block.tsx`), calls `sync(code, language)`, and sets `reset = knownLines === 0 || result.lines.length < knownLines || result.lines[knownLines - 1] !== previous.lines[knownLines - 1]`. It answers `lines: reset ? result.lines : result.lines.slice(knownLines)`, `tail: result.tail`, and `covered`: the number of characters of the code it now covers (0 after a tokenize failure). The client keeps `code.slice(0, covered)` and computes its finished text with `withoutTail` (`drawn-lines.ts`), which drops the tail line's characters, so a `\r\n` is counted as two characters there.
  - `AppendDocument({ id, path, text, final }) → { lines, lineCount }`: appends to document `id` (created on its first append, with the language chosen from `path`'s extension) and returns the tokens of the lines this append finished, and with `final: true` the last line too. `lineCount` is the number of lines tokenized so far for `id`. The worker applies no limit.
  - `Forget({ id })`: drops `id`'s state.
- `languages.ts` (worker side): `languageOfPath` returns a path's extension, lowercased and without the dot, which `ensureLanguage` looks up as an id or alias (`shiki-highlighter.ts:36-43`; `mjs`, `cjs` and `yml` are aliases already). A table maps only extensions that are not Shiki ids or aliases (`h` → `c`). A path with no extension gives `undefined`; an extension Shiki does not know draws plain.
- `tokenizer-handlers.ts`: `TokenizerRpcs.toLayer(...)`, holding the `LineTokenizer` and document state per `id`; it starts no runner, so tests import it.
- `tokenizer-worker.ts` (worker entry): loads Shiki and provides `tokenizer-handlers.ts` to `RpcServer.layerProtocolWorkerRunner` with `BrowserWorkerRunner.layer`.
- `tokenizer-client.ts`: creates the live `TokenizerClient`. It creates the worker with `Effect.acquireRelease(Effect.sync(() => new Worker(new URL('./tokenizer-worker.ts', import.meta.url), { type: 'module' })), (worker) => Effect.sync(() => worker.terminate()))` and passes `() => worker` to `BrowserWorker.layer`, because that layer does not terminate a worker it did not spawn. The protocol is `RpcClient.layerProtocolWorker({ size: 1, concurrency: 1 })`. Created in `renderer.ts` setup inside the plugin scope, so closing the scope terminates the worker. There is one worker for the plugin's lifetime; a call that fails with a worker error is logged with `logWarning`, and the block or document keeps the tokens it has and draws the rest plain. `logDebug` when the worker spawns and terminates.
- `highlight-document.ts`: `makeHighlightDocument(client: TokenizerClient, path: string, { limit = HIGHLIGHT_LIMIT })`, with `HIGHLIGHT_LIMIT = 2_000_000` exported for tests. `append` splits with `splitLines` on the main thread at once (so lines show before tokens). While fewer than `limit` characters have been sent, it queues an `AppendDocument` call with the new part, whole (so the part that crosses the limit is sent, at most 64 KB past it); calls run one at a time in order. Once `limit` characters are sent, `append` and `finish` send nothing more, and a `Forget` is queued behind the calls in flight. Tokens for lines that start at or after character `limit` are discarded, so those lines keep `tokens: undefined`. Each response fills tokens for the next lines. The document compares the response's `lineCount` with the number of lines the text sent so far finishes (`splitLines(sentText).length - 1`, plus 1 after `final`); on a difference it stops applying tokens and logs `logWarning`. `logDebug` when a document opens, closes and reaches the limit.
- `code-block.tsx`: `codeBlockFor(client: TokenizerClient)`. `ShikiCodeBlock` holds its lines, tail, `syncedCode` and `finishedLength` from the last applied response, and keeps at most one `SyncCode` in flight; code that arrives meanwhile only updates a `latestCode` ref. With `finishedText = syncedCode.slice(0, finishedLength)`, it sends `from: finishedLength, text: code.slice(finishedLength), knownLines: lines.length` when `code.startsWith(finishedText)` and the language is unchanged, otherwise `from: 0, text: code, knownLines: 0`. A response sets `lines` to `reset ? returned : lines.slice(0, knownLines).concat(returned)`, and sets the tail, `syncedCode` and `finishedLength`; then, if `latestCode` differs from the code it synced, it sends the next `SyncCode`. The `id` comes from `nextBlockId` in `block-ids.ts`, one counter shared by fences and documents, and is created inside the effect run; the effect cleanup sends `Forget` and clears the held state and the in-flight flag; a response for an `id` that is no longer current is dropped. A StrictMode remount (`src/renderer/src/main.tsx:27`) therefore starts from `from: 0` with a new `id`. Finished `Line` objects keep their identity, so `linesToDraw` and the `HighlightedLine` memo are unchanged.
- `renderer.ts`: creates the client and calls `Ready`. On success it provides `HighlightKey`; on `TokenizerLoadFailed` it logs `logError('Shiki failed to load', message)` and provides nothing, as `renderer.ts` does today.
- `shiki-highlighter.ts`, `line-tokenizer.ts`, `languages.ts`: run inside the worker only.

## Design rationale

**One `ReadFile` stream with a header first.** The panel needs the size and kind before any text, and the host is the only side that can stat the file. A separate `StatFile` call would let the two calls see different files. Errors are a closed union, so the panel's message table is exhaustive. The payload schema refuses a relative or UNC path, so `readFile` never sees one. The header-first order is not expressed in the type; `useFile` checks it at the boundary.

**Text, not bytes, over the wire.** RPC values are JSON-encoded (`Schema.toCodecJson`); bytes would need base64 (+33%). The host decodes UTF-8 with a streaming decoder, so a character split across chunks is decoded once, whole.

**The highlight limit lives in dia-highlight.** The limit exists because of Shiki's speed (6.1 s per MB measured), which only dia-highlight knows. A caller asks for a highlighted document; it does not choose how much is highlighted. The document enforces it on the main thread, so text past the limit never crosses to the worker.

**The language is chosen from the file name in dia-highlight.** Shiki's ids and aliases do not cover every extension (`.h`), and the table that fixes that belongs to the module that owns Shiki.

**One line rule on both sides.** Lines split on `\n` or `\r\n` (`splitLines` in `tokens.ts`), the rule Shiki's tokenizer uses (`@shikijs/primitive/dist/index.mjs:80`); the main thread and the worker both use it, and tokens are matched to lines by index. The worker returns its line count with each response, so a disagreement is detected and logged instead of drawing tokens on the wrong lines.

**Incremental fence sync.** Responses cross the worker boundary as copies, so the client keeps the finished lines it already has and the worker sends only new ones. Finished lines keep their identity, and neither side re-sends what the other holds.

**One worker for fences and files.** ADR-0095 moves tokenizing off the main thread. Fences and files share the worker through `layerProtocolWorker({ size: 1, concurrency: 1 })`, so a fence's tokens can wait for the `AppendDocument` call already running, about 0.4 s for a 64 KB part. Effect RPC over the worker gives schema-checked messages, as every other dia boundary uses.

**`openFile` as a service, the shown file as a plugin-owned store.** Plugin exports cannot import renderer code (ADR-0059), so other plugins reach `openFile` through `FilesKey`. `openFile` runs from click handlers and from outside React, and plugins get no atom registry outside hooks, so dia-files keeps the per-pane shown file in its own store.

**Virtualised rows with a fixed height.** Rows never wrap and the line height is fixed at 20 px, so every row has the same height, and `useVirtualizer` needs no measuring. A 50,000-line file keeps about 60 rows (visible plus overscan) in the DOM.

## Rejected alternatives

- **Tokenize the whole file in the background** — 5 minutes of one core for a 50 MB file; the user chose the 2 MB limit.
- **Tokenize only the lines around the viewport** — lines inside a multi-line comment or string that started above the window get wrong colours.
- **Stream bytes and decode in the renderer** — base64 overhead, and the decoder state would live on the side that does not own the file.
- **A hand-rolled `postMessage` protocol** — untyped messages; Effect RPC is already the project's boundary tool.
- **Store the shown file in an `Atom.family`** — needs the registry outside hooks, which plugins do not get.
- **A virtualised document component in dia-highlight** — deferred until a second consumer needs it.

## Tests

- `read-file.test.ts` (real files in a temp directory, `NodeFileSystem`): header then text for a small file; a 3-byte UTF-8 character split across a 64 KB boundary decodes once; a file over 50 MB (created with `FileSystem.truncate` to 50,000,001 bytes) → `FileTooLarge` with its size; NUL in the first chunk → `FileIsBinary`; missing → `FileNotFound`; a directory → `NotAFile`; `.png` → header with `kind: 'image'` and no text.
- `calls.test.ts`: `AbsolutePath` refuses `src/a.ts` and `\\host\share\a.ts`.
- `codeBlockFor` and `makeHighlightDocument` tests use `makeInProcessTokenizerClient` (`in-process-client.ts`): `RpcTest.makeClient(TokenizerRpcs)` (`effect/rpc/RpcTest.ts:28`) provided with the worker's real handlers from `tokenizer-handlers.ts`, so tests do not spawn a worker.
  - `highlight-document.test.ts`: lines readable before tokens; tokens arrive for appended lines; `finish` highlights the last line; with `limit: 50`, lines starting past character 50 get no tokens and no `AppendDocument` is sent for them; `close` stops updates; a CRLF file's line text has no `\r`.
  - `code-block.test.tsx`: the existing cases, through the client; a finished line keeps its identity across syncs; code streamed one character at a time while a sync is in flight ends with tokens for the final code.
  - `tokenizer-rpcs.test.ts`: `CodeTokens` and an `AppendDocument` result survive a round trip through `Schema.toCodecJson`, including a `Token` with an empty `style`.
  - `languages.test.ts`: `index.ts` → `ts`, `a.mjs` → `mjs`, `config.yml` → `yml`, `a.h` → `c`, `README` → `undefined`.
  - `line-tokenizer.test.ts` keeps its cases; its imports of `Line` and `Tokenized` change to `tokens.ts` and `drawn-lines.ts`.
  - `code-block.test.tsx` also streams a CRLF fence in pieces and checks its lines match the fence tokenized at once.
- `file-panel.test.tsx` (jsdom, faked `window.dia.plugins.subscribe` as in `terminals-panel.test.tsx`): each S9 message, with 50,000,001 bytes reading "File is 51 MB"; a `.md` renders Markdown by default and Source shows lines; a `.md` opened with a `line` opens in Source; a `.md` over 1,000,000 bytes opens in Source with no toggle; a relative path resolves against the pane's `cwd`; a `None` resets to `Loading`.
- `file-text-view.test.tsx` stubs `ResizeObserver`, `HTMLElement.prototype.clientWidth` and `clientHeight` to a 400 px viewport, `scrollHeight` to the content's style height (the virtualizer clamps a scroll target to `scrollHeight - clientHeight`), and `Element.prototype.scrollTo` with a spy, because jsdom does no layout. 50,000 lines render fewer than 200 `[data-line]` elements; with `line: 40000` the spy's last call has a `top` that centres row 39,999 (the virtualizer may call it more than once; unverified), and after the test sets `scrollTop` to that value and fires `scroll`, the row `data-line="40000"` has `data-mark="highlighted"`; a `request` increase adds at least one more call. Real scrolling is checked in the app (S6).
- `src/main/ipc/window-ipc.test.ts` (new, `electron`'s `shell` mocked): `revealPath` calls `showItemInFolder` for a file and for a directory, with `C:/a/b.ts` passed as `C:\\a\\b.ts`, and not for a missing path.

## Docs

- New ADR-0096: the File panel reads files through a host RPC with a 50 MB cap and a 2 MB highlight limit, and dia-highlight tokenizes in a Web Worker over Effect RPC. Amends ADR-0095 (worker done); ADR-0095's status becomes "accepted, amended by ADR-0096" in its file and in `docs/adr/README.md:105`, as ADR-0094's is.
- The JSDoc of `Tokenized`, `linesToDraw` (no `{@link LineTokenizer.sync}`), `codeBlockFor`, `HighlightKey` ("once the worker has loaded Shiki") and `LineTokenizer` (one per `id` in the worker) is updated; every new export (`ROW_HEIGHT`, `HIGHLIGHT_LIMIT`, `FileState`, `FileLines`, `PlainLines`, `TokenizerRpcs`, `TokenizerClient`, the `drawn-lines.ts` and `shown-files.ts` exports) gets JSDoc.
- `docs/designs/threads.md` is updated for `revealPath(path)` where it names `revealPath`.
- A `docs/reasoning/` entry, indexed in `docs/REASONING.md`: Vite's worker format defaults to `iife`; `BrowserWorker.layer` does not terminate a worker it did not spawn; a `ctx.serve` handler cannot require services; Electron's `showItemInFolder` with forward slashes (once checked).
- `.impeccable/design-full.md` gains a File panel section (header, size line, Rendered/Source toggle, row height, gutter); the UI work follows the `impeccable` skill, as `src/renderer/CLAUDE.md` requires.
- `docs/designs/dia-highlight.md`: note that PR 2 named the line component `CodeLine` and replaced `CodeBlock`'s local tokenizer with the worker client.

## Changes during implementation

- `FileHeader` and `FileText` are `Schema.TaggedStruct`s, constructed with `.make`.
- `MAX_FILE_SIZE` (`calls.ts`) and `CHUNK_SIZE` (`read-file.ts`) are exported for tests; the File panel's too-large message reads its limit from `MAX_FILE_SIZE`.
- `languageOfPath` finds the extension with `extensionOf`, now exported from `src/shared/local-image.ts`.
- A highlight document stops, logs a warning and sends `Forget` when a queued call dies or the line counts disagree, and sends nothing more after it stops.
- `useFile` returns `Loading` while its state belongs to an earlier `path`.
- `highlight.ts` re-exports `splitLines` from `tokens.ts`, because `plugin.json` exports only `highlight.ts` and `PlainLines` imports `@dia-plugin/dia-highlight/highlight`.
- `HighlightDocument.lineCount()` is at least 1: an empty document has one empty line, as `splitLines('')` does.
- The worker answers `covered`, not `finishedLength`; see `SyncCode` above.

## Refinement Record

### Round 1

**Applied**
1. *Correctness* — `Schema.TaggedErrorClass` does not exist; errors use `Schema.TaggedError` (`Schema.ts:16775`, as `dia-terminals/terminals.ts:32`).
2. *Correctness* — Vite's worker format defaults to `'iife'`; added `worker: { format: 'es' }` and the rule that the worker imports no `@dia-plugin/*`, `@dia/plugin` or React. S7 now names the packaged-scheme check.
3. *Correctness* — `BrowserWorker.layer` does not terminate a worker it did not spawn; the client creates and terminates the worker with `acquireRelease`, protocol `size: 1, concurrency: 1`.
4. *Project rule: types from schemas* — `Token` and `Line` are schemas in `tokens.ts` (imports only `effect`).
5. *Correctness* — copies across the worker boundary break `Line` identity and re-send all code; `SyncCode` is incremental (`from`, `knownLines`). Added beyond the finding: a `Resync` answer for a worker that lost the fence's state.
6. *Correctness* — the last line of a file with no final newline was never tokenized; added `finish()` and `final`.
7. *Contradiction* — the rationale rejected two line splitters while the design had two; replaced with one shared `splitLines` rule and a line-count check.
8. *Correctness against CSS* — `.dia-code [data-line]` wraps (`index.css:317-324`); added `data-nowrap`, the CSS rule, row structure and `rowHeight`.
9. *Dependencies, React Compiler* — listed `@tanstack/react-virtual`; `'use no memo'` in `file-text-view.tsx` (compiler incompatibility unverified; checked in the app).
10. *Test claims in jsdom* — the virtual-list test stubs layout and `scrollTo`.
11. *Project rule: JSDoc on every export* — added to every export in `calls.ts`, `files.ts`, `tokens.ts` and `highlight.ts`.
12. *Throttling in the wrong place* — moved the once-per-frame rule into `HighlightDocument.subscribe`.
13. *followHost semantics* — `None` closes the document and clears text; completion calls `finish()`; `PluginCallInvalid` is shown as `FileUnreadable`.
14. *Define Errors Out of Existence* — header-first order checked at the `useFile` boundary.
15. *Information hiding* — `CodeLine` doc no longer prescribes a `<pre>`; a virtualised document component is deferred (Rejected alternatives).
16. *Undefined call path* — added `revealPath` in `actions.ts`/`plugin-api.ts`, the new test file and the doc and log changes.
17. *Range* — non-goal for lines past the browser's maximum element height (limit unverified).
18. *State and Markdown size* — `text` kept only where needed; `.md` over 1,000,000 bytes opens in Source.
19. *Readiness signal* — `Ready()` RPC.
20. *Queue claim* — stated the shared-worker wait (about 0.4 s per 64 KB part).
21. *Tests* — `FileSystem.truncate` instead of `truncate`; `RpcTest.makeClient` for client tests; "first chunk, at most 64 KB".
22. *Logging, constants, manifest* — logging for the worker client and document, `Duration.millis(150)`, `plugin.json`, `isFiles`.

**Rejected** — none.

**Escalated** — none.

### Round 2

**Applied**
1. *Correctness* — a `ctx.serve` handler's stream has no requirements (`src/shared/plugin/api.ts:277-279`); `readFile` takes `fs` as an argument, read in setup.
2. *Correctness* — rows were in flow and translated; named the scroll element, the `getTotalSize()` sizer and absolutely positioned rows.
3. *Correctness* — `.dia-code` sets no `line-height` (`index.css:374`), so a computed read gives `NaN`; `ROW_HEIGHT = 20` and a `line-height: 1.25rem` rule. Partly applied: the proposed test that reads `index.css` text to compare it with the constant is not added, because it tests the stylesheet's source text, not behaviour; the app check of S7 covers it.
4. *Correctness* — `code-block.tsx` imports values from `line-tokenizer.ts`, which imports Shiki (`line-tokenizer.ts:1-4`); `drawn-lines.ts` holds the shared values.
5. *Correctness* — the effect's `cancelled` flag (`code-block.tsx:19-27`) would discard every worker reply while a fence streams; at most one `SyncCode` in flight, with a `latestCode` ref.
6. *Correctness* — `LineTokenizer.sync` exposes no reset; defined how the worker rebuilds the code and derives `reset`.
7. *Correctness* — `() => worker` never yields a fresh worker, so `Resync` was unreachable; removed it, and a worker error is logged and leaves tokens as they are.
8. *Correctness* — `Ready` had no failure; added `ShikiLoadFailed`.
9. *Efficiency, ambiguity* — the limit moves to the main-thread document, so text past 2,000,000 characters is not sent; `lineCount` defined as lines tokenized so far.
10. *testing-principles* — the limit is a parameter, so a test uses `limit: 50`.
11. *Correctness, tests* — `TokenizerClient` is `RpcClient.RpcClient<…>`; added a JSON codec round-trip test.
12. *Information Hiding* — `openDocument(fileName)`; dia-highlight owns the extension-to-language table (`languages.ts`).
13. *Project rule: hooks directory* — `useShownFile` moves to `hooks/use-shown-file.ts`.
14. *Correctness* — `text` kept only for a `.md` up to 1,000,000 bytes.
15. *Correctness* — a `.md` opened with `line` opens in Source; a `line` past the end scrolls to the last line; a non-positive `line` is dropped.
16. *Project rule: UI work* — `impeccable`, `.impeccable/design-full.md`, `ToggleGroup`, `LocalImage` `panel` variant.
17. *Project rule: tagged constructors* — `FileState` is a `Data.TaggedEnum`; `Unresolvable` moves to `FilePanel`.
18. *Correctness* — `File.Info.size` is a `bigint` `ByteSize`; converted with `Number`.
19. *Correctness (unverified)* — `showItemInFolder(resolve(path))` normalises separators.
20. *Correctness* — `formatMegabytes` would print "50.0 MB"; the message uses `Math.ceil`.
21. *Test brittleness (unverified)* — the scroll test asserts the spy's last call.
22. *Correctness* — a file opened before Shiki is ready gets a document when `HighlightKey` appears.
23. *Information Hiding* — `CodeLine`'s DOM contract and `line(index)` identity are stated in JSDoc.
24. *Project rules: docs* — ADR-0095 status, `threads.md`, a reasoning entry.
25. *Correctness* — `splitLines` splits on `\r?\n`, as Shiki does (`@shikijs/primitive/dist/index.mjs:80`).

**Rejected** — none (finding 3 partly applied, see above).

**Escalated** — none.

### Round 3

**Applied**
1. *Correctness* — tokens omit line endings, so the client could not compute `from` for CRLF code; the worker returns `finishedLength`, and the client keeps `syncedCode`. Added a CRLF streaming test.
2. *Correctness* — `reset` was false with `knownLines: 0`, so a client that restarted appended to stale lines; `reset` is true whenever `knownLines === 0`.
3. *Correctness* — StrictMode (`src/renderer/src/main.tsx:27`) runs cleanup and remount with state kept, after `Forget`; the `id` is created per effect run and the cleanup clears the held state. Same rule for documents and `useFile`.
4. *Correctness* — the limit, the JSDoc and the test disagreed; defined as "lines that start before character `limit`", with the crossing part sent whole and later tokens discarded, and no calls after the limit.
5. *Correctness* — the `lineCount` check compared a count with itself; it now compares with the lines the sent text finishes.
6. *Correctness, efficiency* — the plain path re-split the whole file per part; `PlainLines` appends incrementally and `text` is kept only for Rendered Markdown. Changed beyond the finding: a file already open when `HighlightKey` arrives stays plain, rather than replaying held text, because no text is held for non-Markdown files.
7. *Correctness* — `mjs`, `cjs` and `yml` are Shiki aliases (checked with `bundledLanguagesInfo`); the table holds only `h` → `c`.
8. *Project rule: types from schemas* — `FilePart` and `FileUnavailable` types derived with `typeof X.Type`; `FileState` constructors; `Loading: Record<never, never>`.
9. *Correctness* — `line-tokenizer.test.ts` imports change; the RPC error is `TokenizerLoadFailed { message }`, distinct from the existing `Data.TaggedError` `ShikiLoadFailed`.
10. *Correctness* — handlers move to `tokenizer-handlers.ts` so tests can import them.
11. *Correctness, CSS* — rows get `width: max-content; min-width: 100%`; `line-height: 20px` so it equals `ROW_HEIGHT` at any root font size; `linesToDraw` uses `splitLines`.
12. *Project rule: JSDoc* — stale JSDoc listed for update; every new export named.
13. *Information Hiding, ADR-0059* — `openDocument(path)`; dia-highlight takes the extension itself, so dia-files needs no `baseName`.

**Rejected** — none.

**Escalated** — none.
