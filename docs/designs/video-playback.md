# Video playback

Play `.webm` and `.mp4` files that agents record, in a reply and in the File panel. dia reads each video from its path and stores no copy.

Skills to invoke before editing: `effect-ts` (protocol handler, stream), `module-design`, `testing-principles` (every test file), `impeccable` and `shadcn` (`LocalVideo`).

## Success criteria

1. `![login flow](test-results/login/video.webm)` in a reply draws a paused player, at most 480 × 270 px, with `login flow` as its accessible name and the path as its tooltip.
2. Seeking to the middle of the video continues playback from there.
3. Clicking a `.webm` path opens the File panel with a player, for a file of any size, including over `MAX_FILE_SIZE`.
4. An H.264 `.mp4` plays in both places.
5. In a reply, a deleted video shows `Video no longer at <path>`. In the File panel, a video already deleted when opened shows the existing `File no longer at <path>`; `Video no longer at <path>` appears there only if the player fails to load.
6. Every agent session's system prompt contains the video line.
7. A UNC path, or a request whose `initiatorOrigin` is not a renderer origin, is refused with 403.

## User journey

1. From the badge on a finished thread's tab, the user opens the thread.
2. The reply shows a paused player. The user presses play, seeks, or goes full screen with Chromium's controls.
3. Or the user clicks a path in a message; the File panel shows the player, the file size and Reveal in File Explorer.

## Out of scope

Recording video, players under tool calls, a new dia tool, remote video URLs, videos in the image gallery.

## Verified facts

- Electron 45.0.0, probe run on Windows: a `<video>` whose `src` is a second custom scheme registered `{ standard, secure, stream }` requests it with `Range: bytes=0-` and sets `request.initiatorOrigin` to the page's origin. A handler answering 206 with `Content-Range`, `Accept-Ranges` and `Content-Length` lets `currentTime` seek.
- Probe: seeking a 100 MB video cancels the earlier response's `ReadableStream`; `request.signal` never aborts.
- `FileSystem.stream(path, { offset, bytesToRead })` exists in `effect` v4.

## Data flow

```
dia-markdown: ![alt](path) → urlTransformFor keeps image and video paths → MarkdownImage → LocalVideo
dia-files:    ReadFile → FileHeader { size, kind: 'video' } → FileState.Video → LocalVideo
renderer <video src="dia-media://file/?path=…"> → main serveLocalMedia → 200 / 206 stream
dia-runs:     sessionAdditions → systemPromptAppend + VIDEO_PROMPT
```

## Shared: `src/shared/local-media.ts` (renamed from `local-image.ts`, platform-neutral)

Owns which local files dia shows, their MIME types, and the URL form.

```ts
export const LOCAL_MEDIA_SCHEME = 'dia-media'
/** `undefined` when the extension is neither an image (png, jpg, jpeg, gif, webp, svg) nor a video (webm, mp4). */
export const mediaMimeType = (path: string): string | undefined
export const isImagePath = (path: string): boolean   // unchanged behaviour
/** True when the extension is webm or mp4, case-insensitively. */
export const isVideoPath = (path: string): boolean
export const localMediaUrl = (path: string): string
/** `undefined` unless the URL is a `dia-media:` URL naming an absolute image or video path. */
export const localMediaPathOf = (url: string): string | undefined
```

`extensionOf`, `isAbsolutePath` and `resolveLocalPath` are unchanged. `.webm` is served as `video/webm`, `.mp4` as `video/mp4`. Every importer moves to the new module and names: `plugins/dia-highlight/languages.ts`, `src/renderer/src/plugin-api.ts`, `src/host/plugin-api.ts`, `components/local-image.tsx`, `src/main/index.ts`. `local-image{,-protocol}.test.ts` are renamed, and `dia-image://` becomes `dia-media://` in `local-image.test.tsx`, `image-gallery.test.tsx`, `markdown-view.test.tsx`, `file-panel.test.tsx`, `transcript-parts.test.tsx` and `subagents-panel.test.tsx`. `imageMimeType` stops being exported. The scheme is renamed because it now serves video; no URL with it is persisted.

## Main: `src/main/local-media-protocol.ts` (renamed from `local-image-protocol.ts`)

```ts
export type LocalMediaRequest = Request & { readonly initiatorOrigin?: string }

export const serveLocalMedia =
  (rendererOrigins: ReadonlyArray<string>) =>
  (request: LocalMediaRequest): Effect.Effect<Response, never, FileSystem.FileSystem>
```

- 403 as today (path not absolute image or video, or origin not a renderer origin).
- 404 when `fs.stat` or `fs.access(path, { readable: true })` fails, or the path is not a file. The body stream logs a read error.
- No `Range` header, more than one range, or a header that does not parse: 200, whole file.
- `bytes=a-b`, `bytes=a-`, `bytes=-n`: 206 with `Content-Range: bytes a-b/size`; `b` is clamped to `size - 1`.
- `b < a` counts as unparsable (200). `bytes=-n` with `n > size` is the whole file as 206. `bytes=-0`, and any valid range on an empty file, are 416.
- A range that starts at or past `size`: 416 with `Content-Range: bytes */size`.
- Every 200 and 206 carries `Content-Type`, `Content-Length`, `Accept-Ranges: bytes`, `Cache-Control: no-store`, and a body from `yield* Stream.toReadableStreamEffect(fs.stream(path, { offset, bytesToRead }).pipe(Stream.tapError(…)))`, which keeps the handler's logger. Images use the same path.

Range parsing is a private pure function: `(header: string | null, size: number) => Full | Partial { start, end } | Unsatisfiable`.

`src/main/index.ts` registers `dia-media` with `{ standard: true, secure: true, stream: true }`.

## Renderer: `src/renderer/src/components/local-video.tsx`

```ts
export interface LocalVideoProps {
  readonly path: string
  readonly alt?: string
  readonly size: 'inline' | 'panel'
}
export function LocalVideo(props: LocalVideoProps): React.JSX.Element
```

`<video controls preload="metadata" playsInline>` in a `<span>` with `display: block` and a fixed 16:9 ratio (`MarkdownImage` renders inside `<p>`; the error state is also a `<span>`) (`inline`: at most 480 px wide, so 270 px tall; `panel`: container width) with `object-contain` (the `<video>` has `m-0 size-full`, overriding typeset's media margin and `height: auto`; the span carries the vertical margin), so the transcript does not shift when metadata loads. Accessible name: `alt`, else the file name. `title`: `path`. On `error`: `Video no longer at <path>`, and a debug log with `error?.code`. Not autoplayed, not part of `ImageGallery`.

Exported from `src/renderer/src/plugin-api.ts` with `isVideoPath`.

## dia-markdown

`urlTransformFor` keeps a local path when `isImagePath || isVideoPath`. `MarkdownImage` renders `LocalVideo size="inline"` for a local path that `isVideoPath`. A remote URL behaves as today.

## dia-files

- `calls.ts`: `FileHeader.kind` adds `'video'`.
- `read-file.ts`: a video path emits only the header, and `MAX_FILE_SIZE` does not apply to it.
- `hooks/use-file.ts`: `FileState` adds `Video: { size }`, and `#header` accepts `'video'` and publishes it.
- `file-panel.tsx`: `Video` renders `LocalVideo size="panel"`, and `sizeOf` includes `Video`.

## dia-runs

`sessionAdditions` in `plugins/dia-runs/host.ts` appends this text after the meta repo's `systemPromptAppend`, separated by a blank line (no separator when the base is empty), whether or not the meta plugin is loaded:

```
To show the user a video file on this computer, write ![title](<path/to/video.webm>) in your reply, with forward slashes in the path. .webm and .mp4 files play inline.
```

## Plugin API version

`src/host/plugin-api.ts` exports `isVideoPath`. `PLUGIN_API_VERSION` in `src/shared/plugin/manifest.ts` goes from `0.0.67` to `0.0.68`, and every `plugins/*/plugin.json` changes.

## ADR

`docs/adr/0110-local-media-protocol.md` amends ADR-0093 (the scheme is `dia-media:`, it serves webm and mp4, it streams and answers byte ranges) and ADR-0096 (`video` header kind, no size limit for video). Add it to the index and mark both "accepted, amended by ADR-0110".

## Docs

Update `docs/reasoning/2026-10-28-untrusted-markdown-urls.md` (names `local-image.ts`, `dia-image:`, image-only paths) and the JSDoc on `ReadFile`, `FileHeader`, `MAX_FILE_SIZE`, `readFile`, `FilePanel`, `urlTransformFor`, `MarkdownImage` and `Markdown` (`markdown-view.tsx`). In `.impeccable/design-full.md`, add the inline video player beside **Agent images**, and the player and `Video no longer at <path>` to the File panel paragraph. Specs under `docs/designs/` record past work and stay.

## Tests

| Criterion | Test |
| --- | --- |
| 1 | `markdown-view.test.tsx`: a video path draws `<video>` with the name and tooltip |
| 2, 7 | `local-media-protocol.test.ts`: ranges, 416, 403, 404 |
| 3 | `read-file.test.ts`: a video over `MAX_FILE_SIZE` emits a `video` header; `file-panel` test |
| 5 | `local-video` test: `error` shows the message |
| 6 | `dia-runs` host test: a fake plugin provides `AgentAdaptersKey` with a backend that captures the `openSession` options; `systemPromptAppend` contains the line, with and without a `MetaRepoKey` provider |
| 2, 4 | in-app run |
| (no leaked file handle) | cancelling the response body closes the file |

## Refinement record

Round 1 (sonnet): 1 blocker (omitted importers), 5 major (ADR number taken, omitted docs, unreadable file answered 206, File panel `video` kind and size, `div` inside `p`), 6 minor. All applied.
Round 2 (sonnet): 3 major (logger lost in `toReadableStream`, cancel behaviour unverified, `.impeccable/design-full.md` omitted), 4 minor. All applied; cancel confirmed by probe.
Round 3 (sonnet): no blockers, 1 major (File panel already shows `File no longer at` for a deleted file), 2 minor (paths with spaces, `Markdown` JSDoc). All applied. Nothing rejected or escalated.
