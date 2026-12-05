# Design: file links in agent replies (PR 3 of #336)

PR 3 of the #336 stack (`feat/file-links`, on `feat/file-panel`, PR #342). A path an agent writes in inline code or as a Markdown link destination becomes a link; clicking it calls `FilesKey.openFile` (`plugins/dia-files/files.ts`), which shows the file in the pane's File panel. Closes #336.

**Non-goals:** bare paths in prose (`see src/a.ts`); whitespace in inline-code paths (rule 1; a link destination may contain whitespace once percent-decoded); reference-style links (`[r][c]`); bare file names without a separator (`` `package.json` ``); a column in `:12:5` (ignored); `~/` paths; file links in archived transcripts, PR bodies or the File panel's own rendered Markdown (no `onOpenFile` there); a hover preview.

## Success criteria

S1-S4 belong to PRs 1-2 of the stack.

| # | Criterion | Proof |
| --- | --- | --- |
| S5 | `` `src/main/index.ts` ``, `` `C:/out/report.md` ``, `` `a/b.ts:42` `` and `[r](out/report.md)` become file links. `` `npm run build` ``, `` `v1.2.3` ``, `` `example.com/x` `` and `` `\\host\share\a.ts` `` do not. | `file-references.test.ts`, `markdown-view.test.tsx` |
| S6 | Clicking a link opens the File panel on that file. A relative path resolves against the pane's directory. `:42` scrolls to line 42 and marks it. | `plugins/dia-chat/markdown.test.tsx` pins the `openFile(paneId, path, line)` call; scrolling to and marking the line is PR 2 behaviour (`file-text-view.test.tsx`); app |

User journey: an agent's reply names `` `src/a.ts:12` ``. The user sees it in the transcript drawn as a link (typeset link colour on the inline code), clicks it, and the pane's right panel opens on File at `src/a.ts`, scrolled to line 12 with the line marked. The thread stays in view.

## Modules

| Module | Owns |
| --- | --- |
| `plugins/dia-markdown/file-references.ts` (new) | Which text names a file, and the file and line it names |
| `plugins/dia-markdown/remark-file-references.ts` (new) | Marking the Markdown nodes that may name a file |
| `plugins/dia-markdown/markdown-view.tsx` | Drawing a marked node as a file link when the reader can open files |
| `plugins/dia-markdown/markdown.ts` | `MarkdownProps.onOpenFile` |
| `plugins/dia-markdown/markdown-images.tsx` | Exports `percentDecoded`, with JSDoc |
| `plugins/dia-chat/pane-id.ts` (new), `markdown.tsx` | Which pane a transcript belongs to; opening a file in it |

### `file-references.ts`

```ts
/** A file a reply names: `path` without its line suffix, and the 1-based `line` it names, if any. */
export interface FileReference { readonly path: string; readonly line: number | undefined }

/** True when inline code `text` reads as a file path (rules below). */
export const isFilePathCode: (text: string) => boolean

/**
 * The file `reference` names, or `undefined` when it names no file on this machine. `reference`
 * is literal path text: inline code as written, or a link destination already percent-decoded by
 * the remark plugin. `directory` is the absolute directory a relative path resolves against
 * ('' resolves none).
 */
export const fileReferenceOf: (reference: string, directory: string) => FileReference | undefined
```

`isFilePathCode(text)` is true when every rule holds, after trimming `text`:

1. Not empty; no whitespace and no backtick.
2. A position suffix `:<line>` or `:<line>:<column>` is set aside for the remaining rules.
3. Contains `/` or `\`, and does not end with one.
4. When it does not start with `./`, `../`, `/`, `\\` or a drive (`C:/`, `C:\`): its first segment is not a hostname (`localhost`, a dotted number such as `127.0.0.1`, or a dotted name whose last label is a generic TLD such as `com`/`io`/`dev`, or a country TLD such as `uk`/`au` when there is no position suffix; the TLD lists are t3code's, `.repos/t3code/packages/shared/src/markdownLinks.ts:79-146`).
5. Its last segment does not end in a version (`/\d\.\d[^.]*$/`, so `lib/react-18.2.0` fails).
6. Its last segment has an extension (`/\.[A-Za-z0-9_-]+$/`), unless it has a position suffix (`src/Makefile:12`).

A UNC path passes these rules; `fileReferenceOf` rejects it. Inline `src/a.ts#L42` fails rule 6, so `#L<n>` takes effect only in link destinations. `isFilePathCode` decides which inline code is marked; `fileReferenceOf` alone decides whether a marked node opens a file.

`file-references.ts` imports `resolveLocalPath` from `@dia/renderer-plugin`, as `markdown-images.tsx:1` does.

| Inline code | Result | Rule |
| --- | --- | --- |
| `src/main/index.ts` | true | |
| `C:/out/report.md` | true | |
| `a/b.ts:42` | true | |
| `npm run build` | false | 1 |
| `v1.2.3` | false | 3 |
| `example.com/x` | false | 4 |
| `and/or` | false | 6 |
| `src/` | false | 3 |

`fileReferenceOf(reference, directory)`:

1. A reference starting with `#` names no file. A trailing `#L<n>` gives line `n` and is removed; any other `#` stays in the path (`C:/d#1/x.ts` names `C:/d#1/x.ts`).
2. The rest is used as written; it is never percent-decoded here.
3. A position suffix `:<line>(:<column>)?` gives the line (the hash wins when both are present) and is removed.
4. `resolveLocalPath(directory, path)` (`src/shared/local-image.ts:80`) must return a path; otherwise there is no reference. This rejects UNC paths (`\\host\share\a.ts`, `//host/a.ts`), every scheme but `file:` (`https:`, `mailto:`), a `file:` URL with a host, and a relative path when `directory` is `''`.
5. `path` is the resolved path for a `file:` URL and the decoded path as written otherwise, so the File panel header shows `src/a.ts`, not the absolute path. A line that is not a positive integer is `undefined`.

### `remark-file-references.ts`

A remark plugin that sets `data.hProperties.dataFileReference` on:

- an `inlineCode` node whose `value` passes `isFilePathCode`, to `value.trim()`, unless it has a `link` or `linkReference` ancestor;
- a `link` node, to its `url` percent-decoded with `percentDecoded` (`markdown-images.tsx:14`; it gains `export` and a JSDoc comment, and leaves a `file:` URL as written for `resolveLocalPath` to decode).

A `linkReference` is not marked. The plugin walks the tree recursively with an in-link flag, as `remark-fence-meta.ts` does, and adds no dependency. `remarkFileReferences` carries JSDoc stating how to consume it, as `remarkFenceMeta` does.

The attribute reaches the rendered element as `data-file-reference`. In `sanitize-schema.ts`, `attributes.a` and `attributes.code` each spread the default list and append `'dataFileReference'`, the property-name form `dataMeta` uses (`sanitize-schema.ts:14`). Marking in mdast, before `rehype-sanitize`, keeps a drive-path destination (`[r](C:/out/report.md)`), whose `href` the sanitizer and react-markdown's `defaultUrlTransform` both drop because `c:` reads as a protocol (`hast-util-sanitize/lib/schema.js:143`). An author can write `data-file-reference` in raw HTML; `fileReferenceOf` validates it and `openFile` only shows a file read-only, so this is accepted, and a test pins it.

### `markdown-view.tsx` and `markdown.ts`

`MarkdownProps` gains:

```ts
/**
 * Opens a file the Markdown names in inline code or a link destination: `path` as written, except a
 * `file:` URL, whose decoded absolute path is passed; the path is checked to resolve, and a relative
 * path (relative to `baseDirectory`) stays relative. `line` is 1-based. Without it no file links
 * are drawn.
 */
readonly onOpenFile?: (path: string, line: number | undefined) => void
```

`Markdown` provides `{ baseDirectory, onOpenFile }` through a module-private React context, with the value memoised on both. Two components read it:

- `MarkdownLink` (`a`): when `onOpenFile` is set and `fileReferenceOf(data-file-reference, baseDirectory)` returns a reference, it draws a file link. Otherwise it draws the link as today (an `<a>` whose `href` the pipeline kept, opening in a new tab).
- `MarkdownInlineCode` (`code`, inline only: fences render through `pre`): the same check; a file link wraps the `<code>`, otherwise `<code>` is drawn as today. Known limit: inline code inside a raw-HTML `<a>` has no mdast `link` ancestor, is marked, and draws a nested anchor; react-markdown passes no parent to a component, so this is not detected.

A file link is `<a href="<file URL>" data-file-link title="Open <path> in the File panel">children</a>`, where `<file URL>` is the `file:` URL of the path resolved against `baseDirectory`. `onClick` calls `preventDefault`, then `onOpenFile(path, line)`. The main window refuses a navigation the click does not cancel (a middle click): `will-navigate` and `setWindowOpenHandler` open only `http:`, `https:` and `mailto:` URLs (`src/main/external-url.ts`). As an `<a>` it takes the typeset link styling from `src/renderer/src/typeset.css` and wraps across lines like any link; the inline code inside it keeps its code styling. `.impeccable/design-full.md` records this under Messages.

No new logging: the click handler delegates to `openFile`, which logs (`plugins/dia-files/renderer.ts:20`).

### `dia-chat`

`pane-id.ts` exports, with JSDoc, `PaneIdContext = createContext<PaneId | undefined>(undefined)`. `Pane` (`pane.tsx`) wraps its `<PaneChat>` element in it, and `SubagentsPanel` (`subagents-panel.tsx:176`) wraps its detail in it. The archived transcript provides none. `PaneIdContext` is a sibling of `PaneDirectoryContext`; merging the two is rejected to keep the change surgical.

`markdown.tsx` reads `PaneIdContext` and `useProvided(FilesKey)` (imported from `@dia-plugin/dia-files/files`). When both are defined it passes `onOpenFile = (path, line) => files.openFile(paneId, path, line)`, memoised on both, to the provided Markdown component.

`PROTOCOL_VERSION` and `PLUGIN_API_VERSION` are unchanged. `PLUGIN_API_VERSION` versions the plugin context (`src/shared/plugin/manifest.ts:15-22`); `MarkdownProps` is a module dia-markdown exports, and no `@dia/renderer-plugin` export changes. Commit `ad1e31ed`, which added `baseDirectory`, bumped it for its new `src/renderer/src/plugin-api.ts` exports (`resolveLocalPath`, `LocalImage`).

Link destinations skip `isFilePathCode`: any destination that resolves to a local path opens the File panel, and a directory or a missing file shows the File panel's own message (`[x](docs)` shows "docs is not a file"). User-authored messages render through the same `Markdown` (`pane.tsx:161-166`), so a path the user wrote is a file link too; this is intended.

`file-references.ts` and `remark-file-references.ts` import `@dia/renderer-plugin`, so `tsconfig.node.json` excludes them and `tsconfig.web.json` includes them, as for `sanitize-schema.ts`.

## Tests

- `file-references.test.ts`: the S5 table, each rule's failing case, `#L42`, `:42:7` (line 42), `file:///C:/out/a.ts` (path `C:/out/a.ts`), `\\host\share\a.ts` and `//host/a.ts` (none), `https://x.com/a.ts` (none), a relative path with `directory` `''` (none), `:0` (line `undefined`), `C:/d#1/x.ts` (path `C:/d#1/x.ts`, no line), `a.ts#L4` (line 4).
- `markdown-view.test.tsx`: every relative-path case renders with `baseDirectory="/work"`; absolute cases need none. With `onOpenFile`, `` `a/b.ts:42` `` renders a link inside which is `<code>`, and clicking calls `onOpenFile('a/b.ts', 42)`; `[r](out/report.md)` calls `('out/report.md', undefined)`; `[r](C:/out/report.md)` calls `('C:/out/report.md', undefined)`; `` [`src/a.ts`](https://x.com) `` is one external link with no file link inside; `` `npm run build` `` is not a link; `` [`src/a.ts`][r] `` with a definition has no nested anchor; raw `<code data-file-reference="src/b.ts">x</code>` opens `src/b.ts`; `[r](out/my%20file.md)` calls `('out/my file.md', undefined)`; `[r](file:///C:/My%20Files/a.ts)` calls `('C:/My Files/a.ts', undefined)`; `` `\\host\share\a.ts` `` and `` `https://x.com/a.ts` `` render as plain `<code>` (marked, rejected by `fileReferenceOf`); `` `a/b.ts` `` with `baseDirectory` `''` is plain code. Without `onOpenFile`, `` `a/b.ts` `` is plain code and `[r](https://x.com)` opens in a new tab.
- `plugins/dia-chat/markdown.test.tsx`: inside `PaneDirectoryContext` `/work` and `PaneIdContext` with `FilesKey` provided, clicking `` `src/a.ts:3` `` calls `openFile(paneId, 'src/a.ts', 3)`; with `PaneDirectoryContext` `/work` but no `PaneIdContext`, no link.
- App (S6): a reply that names `` `src/a.ts:3` `` in the packaged app; clicking it opens File on `src/a.ts` with line 3 marked.

## Refinement Record

### Round 1 (subagent, sonnet)

| Finding | Tag | Decision |
| --- | --- | --- |
| F1 `Makefile:12` fails rule 3 | major | Applied |
| F2 inline code percent-decoded; reuse `percentDecoded` | major | Applied |
| F3 `linkReference` ancestor | major | Applied |
| F10 impeccable for link styling | major | Applied: run before any CSS |
| F16 two gates | minor | Applied: stated which gate decides |
| F6 `..` unnormalised | minor | Rejected: Node's `fs` resolves `..`; the header shows the path as written |
| F4, F5, F7, F8, F9, F11-F15, F17-F20 | minor | Applied |

### Round 2 (subagent, sonnet)

| Finding | Tag | Decision |
| --- | --- | --- |
| 1 bump `PLUGIN_API_VERSION` for `onOpenFile` | blocker | Rejected: the version covers the plugin context (`manifest.ts:15-22`); `ad1e31ed` bumped it for `plugin-api.ts` exports, not for `baseDirectory` |
| 2 `percentDecoded` is not exported | major | Applied |
| 3 store trimmed inline code | minor | Applied |
| 4 `onOpenFile` JSDoc vs `file:` | minor | Applied |
| 5 unstated scope (bare names, any destination, user messages) | minor | Applied |
| 6 sanitize spreads the default `a` list | minor | Applied |

### Round 3 (subagent, sonnet)

| Finding | Tag | Decision |
| --- | --- | --- |
| 1 relative-path tests need a `baseDirectory` | major | Applied |
| 2 nothing pins the gate in `MarkdownInlineCode` | major | Applied |
| 3 nothing pins percent-decoding | major | Applied |
| 4 whitespace non-goal covers only inline code | minor | Applied |
| 5 `#` split cuts paths with `#` | minor | Applied differently: only a trailing `#L<n>` is read; other `#` stays in the path |
| 6 plugin bullets contradict | minor | Applied |
| 7 inline comment in a snippet | minor | Applied |
| 8 S6 proof scope | minor | Applied |

Round budget (medium, 3) spent. No escalated findings.

## Changes during implementation

- A file link is an `<a>` whose `href` is the file's `file:` URL, not an `<a href="#">`: Biome's `lint/a11y/useValidAnchor` refuses an anchor whose `href` is `#` with a click handler. A `<button>` was tried first and rejected: Chromium lays out a `<button>` as `inline-block` even with `display: inline`, so a long link text moved to the next line as one box instead of wrapping. Biome's `lint/a11y/useSemanticElements` refuses a `<span role="button">`.
- `PaneIdContext` wraps the `<PaneChat>` element in `Pane` rather than the tree inside `PaneChat`; both give every transcript in the pane the id, and wrapping the element re-indents one element instead of about 300 lines.
