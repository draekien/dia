# React Markdown renderer (`dia-markdown`)

**Scope:** module — `plugins/dia-markdown/markdown-view.tsx` and the files it splits into.

**Highlighting has since moved:** the TanStack Highlight parts of this spec (`highlighter.ts`, `remarkHighlightCodeBlocks`, the `th-*` sanitize allowances and CSS) are replaced by the `dia-highlight` design spec (deleted, in git history) (ADR-0095).

## Name and Purpose

`Markdown` (the component `dia-markdown` provides under `MarkdownKey`) renders a string of untrusted, possibly partially streamed Markdown, with sanitised inline HTML, as dia's typeset prose block.

## Context

- Today the component renders with `@tanstack/markdown` 1.0.0. That package passes highlighted code to React as an HTML string (`dist/react.js:88-93`), passes overrides no AST node (`react.js:172`), and has no sanitiser (a non-goal in its `syntax-profile.md`). Those three limits block #336 (paths in replies become links) and sanitised HTML in PR bodies and release notes (#283).
- The confirmed scope is: replace the parser with react-markdown 10.1.0 + remark-gfm 4.0.1, keep TanStack Highlight 1.2.0 through its remark adapter, and render sanitised raw HTML in every consumer. Behaviour must match today's `markdown-view.test.tsx`. `MarkdownKey`/`MarkdownProps` do not change.

## Interface

Unchanged. `plugins/dia-markdown/markdown.ts`:

```ts
interface MarkdownProps {
  readonly content: string          // raw Markdown, may be partially streamed
  readonly className?: string       // appended to the typeset wrapper
  readonly baseDirectory?: string   // absolute directory a relative image path resolves against
}
```

`markdown-view.tsx` keeps exporting `Markdown = memo(function Markdown(props: MarkdownProps))`.

Rendering contract (what a caller can rely on):

| Input | Output |
| --- | --- |
| ```` ```ts {2} ```` fence | `pre.th-code.th-code--line-numbers`, one `span.th-line[data-line]` per line, `.th-*` token spans, line 2 also `.th-line--highlighted` |
| `// [!code ++]` / `// [!code --]` in a fence | line gets `.th-line--inserted` / `.th-line--deleted`; marker text removed |
| Unclosed fence while streaming | the code so far as a code block |
| Trailing empty heading `#`, list item `- `, blockquote `>` while streaming | not rendered |
| Bare `https://…`, `<https://…>` | link (GFM literal autolink and CommonMark autolink) |
| `www.example.com`, `a@b.co` | link (`http://www…`, `mailto:`) — new: GFM literal autolink |
| `https://` alone, `xhttps://a.com` | not linked |
| Any link | `target="_blank" rel="noreferrer"` |
| `![a](https://h/x.png)` or `<img src="https://h/x.png">` | "Load image from h" button; image loads after click |
| `![a](out/x.png)`, `![a](C:/x.png)`, `![a](file:///C:/x.png)`, or the same as `<img src>` | `LocalImage` through `dia-image:` (ADR-0093) when `resolveLocalPath` gives an image path; otherwise the alt text as plain text |
| `<details><summary>`, `<kbd>`, `<sub>`, tables, etc. in raw HTML | rendered as elements |
| `<picture>`, `<source srcset>` | removed; an inner `<img>` follows the image rules |
| `<script>`, `<style>` (with their contents), `on*=` attributes, `style=` attribute, `javascript:` href | removed |

## Pipeline

```tsx
const remarkPlugins = [remarkGfm, remarkTrimStreamingPlaceholder, [remarkHighlightCodeBlocks, { highlighter, lineNumbers: true }]]
const rehypePlugins = [rehypeRaw, [rehypeSanitize, sanitizeSchema]]
const components = { a: MarkdownLink, img: MarkdownImage }
// module scope; only urlTransform depends on props (useMemo on baseDirectory)
<ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} urlTransform={urlTransform} components={components}>
```

Order and why:

1. `remark-gfm` — tables, task lists, strikethrough, literal autolinks.
2. `remarkTrimStreamingPlaceholder` — drops a trailing empty heading, list item or blockquote (ports `streamingMarkdownExtension`'s only behaviour, `@tanstack/markdown/dist/extensions/streaming.js`).
3. `remarkHighlightCodeBlocks` (`@tanstack/highlight/remark`) — replaces each `code` mdast node with a `pre` carrying TanStack Highlight's hast (`dist/remark.js`), reading `lang` and `meta` (`{2}`) from the mdast node, which is where the fence metadata exists.
4. `rehype-raw` — parses `raw` nodes into elements so they can be sanitised.
5. `rehype-sanitize` with `sanitizeSchema` — runs last among rehype plugins so it sees every element, including the highlighter's.
6. react-markdown applies `urlTransform` after all rehype plugins (`lib/index.js` `transform`, L359-410), then `components`.

## Internal Decomposition

Organised by the knowledge each part owns:

- **`markdown-view.tsx`** — the `Markdown` component: the plugin list above, the typeset wrapper, `memo`.
- **`highlighter.ts`** — exports the `createHighlighter({ languages })` result (`@tanstack/highlight/core`) with today's 32 languages. The `createTanStackMarkdownHighlighter` wrapper and `@tanstack/highlight/markdown` import are dropped: the remark adapter takes a `Highlighter` and calls its `tokenize` (`remark.d.ts`, `internal/code-fence.js`). An unknown or missing `lang` falls back to `plaintext` (`core.js:4`).
- **`sanitize-schema.ts`** — `sanitizeSchema`: `defaultSchema` (imported from `rehype-sanitize`) plus
  - `pre`, `span`: `className` values matching `/^th-/` (every class TanStack Highlight emits: `th-code*`, `th-line*`, `th-token`, `th-<kind>`, `th-decoration`; `markdown.js:33-48`, `core.js:111-120,235-255`); `span`: `dataLine`; `pre`: `dataLanguage`, `dataTitle`. `code` keeps the default (no class needed; the adapter emits `properties: {}`).
  - `strip: [...defaultSchema.strip, 'style']`, so `<style>` content is not shown as text.
  - is wrapped in `withImagePolicy` from `markdown-images.tsx`.
- **`markdown-images.tsx`** — the single owner of image policy. Exports:
  - `withImagePolicy(schema)` — returns `schema` without `protocols.src`, so an image `src` such as `C:/x.png` reaches `urlTransform` (the default schema reads it as scheme `c` and strips it; `hast-util-sanitize` `safeProtocol`; with no `protocols.src` entry `safeProtocol` returns true).
    It also drops `picture` and `source` from `tagNames` (`schema.js:62,182,191`): `<source srcset>` is not an attribute `urlTransform` sees, so it could make a `<picture>` load a different host than the "Load image from <host>" button names. In `defaultSchema`, `src` is allowed only on `img`, so no other element reaches the `defaultUrlTransform` fallback with a `src`.
  - `urlTransformFor(baseDirectory)` — `(url, key, node)`: when `node.tagName === 'img'` and `key === 'src'`, keeps an absolute `http(s)` URL, resolves anything else through `resolveLocalPath` + `isImagePath`, else `null`; every other attribute goes through react-markdown's `defaultUrlTransform`.
  - `MarkdownImage` — `components.img`. Renders `RemoteImage` for an `http(s)` `src`, `LocalImage` for any other non-empty `src` (only a resolved absolute path reaches here), and the `alt` text as plain text when `src` is absent — which is how a `null` from `urlTransform` arrives (react-markdown sets `src = null` and `hast-util-to-jsx-runtime` omits it). Destructures `node` away.
  - Moves `isRemoteImage`, `percentDecoded`, `localImagePath`, `RemoteImage` from `markdown-view.tsx`.
- **`MarkdownLink`** (in `markdown-view.tsx`, unexported) — `components.a`: destructures `node` away, adds `target="_blank" rel="noreferrer"`.
- **`remark-trim-streaming-placeholder.ts`** — the remark plugin in step 2.

Deleted: `autolinkExtension` and its helpers (`count`, `trimTrailingPunctuation`, `hasHost`, `urlLink`, patterns) — remark-gfm's literal autolink applies the same rules (micromark-extension-gfm-autolink-literal: previous character not an ASCII letter, trailing-punctuation trail, unbalanced `)` trimmed).

## Other changes

- `package.json`: remove `@tanstack/markdown`; add `react-markdown` 10.1.0, `remark-gfm` 4.0.1, `rehype-raw` 7.0.0, `rehype-sanitize` 6.0.0 (it re-exports `defaultSchema` and `Options`).
- `markdown-view.test.tsx:12`: `tm-code--line-numbers` → `th-code--line-numbers`, the only existing assertion that changes. New tests cover `[!code ++/--]`, sanitised HTML, HTML images, `www.`/email autolinks, and `<style>` stripping.
- `src/renderer/src/index.css:350`: `pre.tm-code--line-numbers` → `pre.th-code--line-numbers` (the remark adapter's class, `highlight/dist/markdown.js:34-37`).
- `docs/reasoning/2026-10-28-untrusted-markdown-urls.md` and its `docs/REASONING.md` row: replace the `@tanstack/markdown` `sanitizeUrl` sentence with react-markdown's `defaultUrlTransform` (safe schemes `http(s)`, `irc(s)`, `mailto`, `xmpp`) and the sanitize schema's `src` exception.
- the `agent-images` design spec (deleted, in git history): the `urlTransform(url, kind, defaultUrl)` sentence becomes `urlTransform(url, key, node)` with react-markdown's `defaultUrlTransform`.
- New ADR `docs/adr/0094-react-markdown-with-highlight-remark-adapter.md` from `template.md`, indexed in `docs/adr/README.md`, recording the three TanStack Markdown limits and the sanitise-everywhere decision.
- Every exported const or function carries JSDoc (purpose and how to consume it).

## Logging

No logging: these are pure synchronous render functions. CLAUDE.md's logging rule applies to Effect code; `renderer.ts` keeps its `Effect.logDebug` on provide.

## Design Rationale

**Highlight in remark, sanitise after** — the fence metadata (`{2}`) exists only on the mdast `code` node; mdast-util-to-hast does not carry `meta` into a hast property that survives `rehype-sanitize`. Highlighting in remark keeps `{2}` and `[!code]` working with no custom rehype code. The cost is allowing `th-*` classes and `data-line` through the schema; raw HTML can then use those classes, which only changes colour.

**Sanitise every consumer** — confirmed in alignment. `MarkdownProps` gains no flag (Strategic Programming: no caller-specific parameter).

**`urlTransform` owns image URL policy** — sanitize keeps its `href` protocol list; for `src` the decision moves entirely to `urlTransform`, so one function decides what an image may load, for Markdown and HTML images alike (ADR-0093, reasoning 2026-10-28).

**No `remend`** — today's streaming extension only trims trailing empty blocks; an unclosed fence already renders as code to the end of the document (CommonMark §4.5). `remend` would add closing of `**`/links, and rewrites incomplete links to a `streamdown:incomplete-*` URL that `defaultUrlTransform` blanks. Not needed for parity.

## Rejected Alternatives

**Default sanitize schema with a custom rehype highlighter after it** — needs a rehype plugin that recovers fence `meta`; the default schema would also strip `C:/` image sources.

**`allowHtml`-style prop per consumer** — rejected in alignment (caller-specific flag).

**Streamdown** — no line highlight or `[!code]` markers; Shiki inline-style theming conflicts with `docs/reasoning/2026-07-18-light-dark-system-theming.md`.

## Known limits

- `clobberPrefix`: sanitize prefixes `id`/`name` with `user-content-`. `MarkdownLink` renders an in-page `#` link with the same prefix and no `target`, so GFM footnote links resolve within one message (found in `/code-review`). Footnote ids are not unique across messages: in a thread where two messages both have `[^1]`, each reference points at `#user-content-user-content-fn-1`, and the browser scrolls to the first element with that id (observed in the packaged app).
- Every update re-parses the whole document (same as today). Not measured.

## Refinement Record

**Round 1 — applied**
- *Correctness* (blocker) — a `null` from `urlTransform` leaves `img` with no `src`; `MarkdownImage` now renders the alt text then (7 existing tests depend on it).
- *Correctness* (blocker) — `highlighter.ts` exports the raw `Highlighter`, not the `createTanStackMarkdownHighlighter` wrapper.
- *Correctness* (blocker) — `markdown-view.test.tsx:12` asserts `tm-code--line-numbers`; listed as the one changed assertion.
- *Correctness* (major) — `node` is passed to every override; `a` and `img` overrides destructure it away.
- *Correctness* (major) — GFM literal autolink also links `www.` and emails; added to the contract as new behaviour, with tests. The guard character class differs from today's `[\p{L}\p{N}]` (micromark: not an ASCII letter); today's test case `xhttps://` still passes.
- *Correctness* (minor) — `<style>` added to `strip`.
- *Correctness* (minor) — `hast-util-sanitize` dependency dropped; import from `rehype-sanitize`.
- *Project rules* (major) — ADR number and index, `REASONING.md` row, the `agent-images` design spec (deleted, in git history) added.
- *Project rules* (minor) — JSDoc on every export stated; logging rule scoped.
- *Information Hiding* (strict) — image policy split across schema, `image-url.ts`, `markdown-image.tsx`; now one module `markdown-images.tsx` owns the `src` sanitize override (`withImagePolicy`), `urlTransformFor` and `MarkdownImage`.
- *Minimize Complexity* (minor) — plugin arrays and `components` are module-scope constants.

**Round 2 — applied**
- *Correctness* (minor) — `<picture><source srcset>` could load an image from a host other than the one the click-to-load button names, because `srcSet` bypasses `urlTransform`. `picture` and `source` are removed from `tagNames`, with a test.

Round 2 raised no blocker or major finding; rounds stopped.

**Round 1 — rejected**
- *Correctness* (minor) — "default schema drops `align` on `td`/`th`". Rejected: `hast-util-sanitize` `lib/schema.js:75` lists `align`.
