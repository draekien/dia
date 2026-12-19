# dia-highlight: Shiki highlighting as a plugin service

PR 1 of the #336 stack (`feat/shiki-highlight`, on `feat/react-markdown-renderer`, PR #338). PR 2 (`dia-files`, the File panel) is the second consumer and extends the contract below.

## Goal

Highlight code with Shiki in one plugin, `dia-highlight`, so that:

- a code fence in a streamed reply tokenizes each finished line once, not the whole block on every streamed token;
- light and dark colours both ship with every token, so switching the theme changes colours without highlighting again.

`@tanstack/highlight` is removed.

**Non-goals (PR 2):** a tokenizer fed by file chunks and a line component for the File panel. PR 2 adds `openDocument(language)` and `Line` to `Highlight`, built on `LineTokenizer` and `HighlightedLine` from this PR.

PR 2 (`docs/designs/dia-files.md`) named the line component `CodeLine`, because `Line` is the token-array type, added `openDocument(path)`, and replaced `CodeBlock`'s local `LineTokenizer` with a client of the tokenizer Web Worker (ADR-0096).

## Success criteria (from Understand)

| # | Criterion | Test |
| --- | --- | --- |
| S1 | A ```` ```ts {2} ```` fence in a reply is highlighted by Shiki, line 2 is marked, and lines are numbered. | `code-block.test.tsx`, `markdown-view.test.tsx`; app |
| S2 | Switching between light and dark changes the token colours, and the fence is not highlighted again. | `code-block.test.tsx` (each token's `style` has `--shiki-light` and `--shiki-dark` and no `color`); app |
| S3 | `// [!code ++]` and `// [!code --]` lines get the added and removed backgrounds, and the notation comment is not shown. | `fence-marks.test.ts`, `markdown-view.test.tsx` |
| S4 | While a fence streams in, lines already finished are not tokenized again. | `line-tokenizer.test.ts`: `codeToTokens` call count, on a fence without notation |

## Responsibilities

| Module | Owns | Does not own |
| --- | --- | --- |
| `dia-highlight` | Shiki, its themes, the regex engine, language loading, tokenizing text that grows, drawing highlighted lines with numbers and line marks | where code comes from, fence syntax (`{2}`, `[!code ++]`), Markdown |
| `dia-markdown` | finding fences in Markdown, reading their language and meta, turning `{2}` and `[!code ++/--]` into line marks, the plain `<pre>` fallback while no highlighter is provided | Shiki, colours, tokenizing |

`[!code ++]` stays a Markdown-fence convention in `dia-markdown`: a real file opened in the File panel shows such a comment as written.

## Public contract: `plugins/dia-highlight/highlight.ts` (listed in `plugin.json` `exports`)

`highlight.ts` imports `react` and `@dia/plugin` for types and `ServiceKey` only, as `plugins/dia-markdown/markdown.ts` does.

```ts
/** How a line is marked: drawn with the highlight, added or removed background. */
export type LineMark = 'highlighted' | 'added' | 'removed'

/** Props of the provided `CodeBlock`. */
export interface CodeBlockProps {
  /** The full code on each render. Lines already highlighted are not highlighted again while the code only grows. */
  readonly code: string
  /** A Shiki language id or alias (`ts`, `typescript`, `sh`); unknown or absent draws plain text. */
  readonly language?: string
  /** 1-based line number → mark. Read during render only. */
  readonly marks?: ReadonlyMap<number, LineMark>
}

/** What `dia-highlight` provides. */
export interface Highlight {
  readonly CodeBlock: ComponentType<CodeBlockProps>
}

const isHighlight = (value: unknown): value is Highlight =>
  typeof value === 'object' && value !== null && 'CodeBlock' in value && typeof value.CodeBlock === 'function'

/** Read with `useProvided(HighlightKey)`; `undefined` until `dia-highlight` has loaded Shiki. */
export const HighlightKey = ServiceKey.make('highlight', isHighlight)
```

## Internal modules

```
plugins/dia-highlight/
  plugin.json             mirrors dia-markdown's: name dia-highlight, the same api, category feature,
                          renderer renderer.ts, load eager, exports [highlight.ts]
  highlight.ts            HighlightKey, Highlight, CodeBlockProps, LineMark (react imported with `import type`)
  shiki-highlighter.ts    createShikiHighlighter: Effect<ShikiHighlighter, ShikiLoadFailed>
  line-tokenizer.ts       LineTokenizer, Token, Line, Tokenized
  highlighted-line.tsx    HighlightedLine
  code-block.tsx          codeBlockFor(highlighter): ComponentType<CodeBlockProps>
  renderer.ts             setup
```

`Highlight` is an object rather than the component itself so PR 2 adds members without changing the key.

### `shiki-highlighter.ts`

```ts
/** dia's loaded Shiki highlighter. */
export interface ShikiHighlighter {
  readonly core: HighlighterCore
  /**
   * The language id to tokenize `language` with, after loading it: `'text'` for an absent or unknown
   * id, or when loading fails. Loads as a side effect, so a later tokenizer can use the id.
   */
  readonly ensureLanguage: (language: string | undefined) => Effect.Effect<string>
}
```

- `createShikiHighlighter()` calls `createHighlighterCore` from `shiki/core` with `engine: createJavaScriptRegexEngine({ forgiving: true })` from `shiki/engine/javascript` (no WASM, no CSP change; `forgiving` skips a pattern the engine cannot convert instead of throwing, per `docs/guide/regex-engines.md`), and `themes: [import('@shikijs/themes/github-light'), import('@shikijs/themes/github-dark')]`: Shiki's best-performance guide (https://shiki.style/guide/best-performance) asks for fine-grained imports, and `bundledThemes` would emit a chunk for every bundled theme. No language is loaded up front. Pre-compiled languages are not used: Shiki's regex-engines guide says they are not yet supported.
- `ensureLanguage` looks the id up in `bundledLanguages` from `shiki/langs`, whose keys include aliases (`ts`, `sh`, `bash`, `md`), so no alias map is needed. An absent or unknown id returns `'text'` without logging; `'text'` needs no loading. A known id is loaded with `core.loadLanguage(bundledLanguages[id])` once. A failed import is logged with `Effect.logWarning` and returns `'text'`.
- Each language's dynamic import becomes its own Vite chunk; the chunk count and the installer size are checked during implementation.

### `line-tokenizer.ts`

```ts
/** A highlighted token: its text and the inline style holding `--shiki-light`, `--shiki-dark` and the font variables. */
export type Token = { readonly content: string; readonly style: Readonly<Record<string, string>> }
/** One line of tokens, without its newline. */
export type Line = ReadonlyArray<Token>
/** One `sync` call's result: the code it covered, the language as passed to `sync`, the finished lines and the unfinished last line. */
export type Tokenized = {
  readonly covered: string
  readonly language: string
  readonly lines: ReadonlyArray<Line>
  readonly tail: Line
}

/** Tokenizes code that grows, highlighting each finished line once. */
export class LineTokenizer {
  constructor(highlighter: ShikiHighlighter)
  /**
   * Makes the tokenizer cover exactly `code` in `language` and returns what it then holds. Command and
   * query in one call by design: the returned snapshot reflects exactly this call's code.
   */
  sync(code: string, language: string | undefined): Effect.Effect<Tokenized>
}
```

- It wraps `ShikiStreamTokenizer` from `@shikijs/stream`, created with the loaded `lang`, `themes: { light: 'github-light', dark: 'github-dark' }` and `defaultColor: false`. Each token's `htmlStyle` then holds `--shiki-light`, `--shiki-dark` and `--shiki-<theme>-font-style` (and the other font properties) where a theme sets them, and no `color`. A `text` token has an empty `htmlStyle`, and its colour comes from `.typeset pre { color: var(--syntax-fg) }`.
- `sync` runs under a one-permit `Effect.Semaphore` owned by the tokenizer, so calls are processed in call order. Inside the permit it runs `ensureLanguage`, because an unloaded `lang` throws in `codeToTokens`. `ensureLanguage` memoizes one load per id, so concurrent calls share one load. Next it compares `code` with the covered code and the resolved language. When `code` equals the covered code, it returns the current snapshot without calling `enqueue`. When `code` starts with the covered code's finished lines (everything up to its last `\n`) and the resolved language is unchanged, it sets the stream's public `lastUnstableCodeChunk` to `''` and enqueues `code` from the end of those lines, so the last line is tokenized again from its start whether it grew or changed. Otherwise it starts a new `ShikiStreamTokenizer`, enqueues all of `code`, and logs the reset with `Effect.logDebug`.
- `enqueue` returns `{ recall, stable, unstable }` (`packages/stream/src/types.ts`). `stable` holds the newly finished lines' tokens, flat, with a `{ content: '\n' }` token ending each line. `sync` appends `stable`, split on the `\n` tokens, to the finished lines. A blank line is an empty `Line`, and the segment after the last `\n` token is not a line. `unstable` replaces the previous tail. `recall` is ignored: it always equals the previous `unstable` length (`packages/stream/src/tokenizer.ts`).
- Each snapshot is a new object with a new `lines` array that shares the finished `Line` objects of earlier snapshots. Its `covered` is the code of the call that produced it.
- If `enqueue` rejects, the tokenizer logs it with `Effect.logWarning`, discards its `ShikiStreamTokenizer` and sets its covered code to `''`, so the next `sync` resets. The returned snapshot has `covered: ''`, no lines and an empty tail, so `CodeBlock` draws all of `code` plain.

### `highlighted-line.tsx`

`HighlightedLine({ line, number, mark })`, wrapped in `React.memo` and keyed by line number, draws `<span data-line={number} data-mark={mark}>` with one `<span data-token style={token.style}>` per token, followed by a newline. Because finished `Line`s keep their identity, a finished line does not re-render on each token.

### `code-block.tsx`

`codeBlockFor(highlighter)` returns the `CodeBlock` component. Each instance owns one `LineTokenizer`, created lazily on first render and kept in a ref. In `useEffect` it runs `sync(code, language)` with `Effect.runPromise` and a cancelled flag, and stores the returned `Tokenized` in state. React StrictMode's second effect run changes nothing.

On render, if `code` starts with `state.covered` and `state.language` equals the `language` prop, the rest of the code, `code.slice(state.covered.length)`, is drawn plain. Its first segment extends the tail line as one plain token, and each later segment is a plain line. Otherwise all of `code` is drawn as plain lines. Line numbers are the index + 1 either way. Output:

```html
<pre class="dia-code" data-language="ts"><code><span data-line="1">…</span>…</code></pre>
```

### `renderer.ts`

```ts
Effect.gen(function* () {
  const started = yield* Clock.currentTimeMillis
  const highlighter = yield* Effect.acquireRelease(createShikiHighlighter, (loaded) =>
    Effect.sync(() => loaded.core.dispose())
  ).pipe(
    Effect.catchCause((cause) => Effect.logError('Shiki failed to load', cause).pipe(Effect.as(undefined)))
  )
  if (highlighter === undefined) return
  yield* ctx.provide(HighlightKey, { CodeBlock: codeBlockFor(highlighter) })
  const finished = yield* Clock.currentTimeMillis
  yield* Effect.logInfo('Shiki loaded', { duration: Duration.format(Duration.millis(finished - started)) })
}).pipe(Effect.forkScoped, Effect.asVoid)
```

If Shiki fails to load, the error is logged and nothing is provided, so dia-markdown keeps its plain fallback. The load runs in a fiber forked into the plugin's scope, so plugin setup does not wait for it. Closing the scope removes the provided value and then calls `dispose()`, which Shiki requires because a highlighter is not released on garbage collection.

Tokenizing runs on the renderer's main thread in this PR: a streamed fence tokenizes only its unfinished last line and new lines on each update. PR 2 moves `LineTokenizer`'s work into a Web Worker, as the best-performance guide recommends, because the File panel tokenizes files of up to 50 MB.

## Changes in dia-markdown

- `components.pre` → `MarkdownCodeBlock`. It reads the `code` child from the hast `node`: the language comes from the `language-*` class, and the meta comes from the `dataMeta` property. It removes the one trailing `\n` that `mdast-util-to-hast` appends to the code text (`lib/handlers/code.js:18`), calls `fenceMarks(code, meta)`, and renders `useProvided(HighlightKey)?.CodeBlock`, or the plain `<pre><code>` while none is provided. A `<pre>` without a `code` child, as raw HTML can have, is drawn unchanged.
- A remark step `remarkFenceMeta` copies `code.meta` to `data.hProperties.dataMeta`; `sanitize-schema.ts` allows `dataMeta` on `code`. Without it, rehype-raw and rehype-sanitize drop `data.meta`. `language-*` on `code` is already allowed by the default schema.
- `fence-marks.ts`: `fenceMarks(code, meta)` returns `{ code, marks }`. It parses `{1,3-4}` from the meta as `highlighted`, and removes a complete `// [!code ++]` or `// [!code --]` (also `#` and `<!-- -->` forms) from every line, the unfinished last line included, as `added` and `removed`. A marker that has only partly arrived stays visible on the last line until it is complete; removing it then changes only the last line, which `LineTokenizer` tokenizes again without a reset. The highlighted lines are clamped to the fence's line count, so `{1-999999999}` marks only lines that exist.
- Removed: `highlighter.ts`, `remarkHighlightCodeBlocks`, and the `th-*` and `dataLine`/`dataLanguage`/`dataTitle` allowances in `sanitize-schema.ts`.

## CSS (`src/renderer/src/index.css`)

The `.th-*` colour rules and the `pre.th-code--line-numbers` and `th-line--*` rules are replaced by rules on `.dia-code`. Each line keeps today's layout (`display: inline-block`, the left padding for the gutter, `white-space: pre-wrap`), with the gutter number from `data-line`:

```css
.dia-code [data-token] {
  color: var(--shiki-light);
  font-style: var(--shiki-light-font-style);
  font-weight: var(--shiki-light-font-weight);
  text-decoration: var(--shiki-light-text-decoration);
}
.dark .dia-code [data-token] {
  color: var(--shiki-dark);
  font-style: var(--shiki-dark-font-style);
  font-weight: var(--shiki-dark-font-weight);
  text-decoration: var(--shiki-dark-text-decoration);
}
.dia-code [data-line]::before { content: attr(data-line); }
.dia-code [data-mark='highlighted'] { background-color: color-mix(in oklch, var(--foreground) 7%, transparent); }
.dia-code [data-mark='added'] { background-color: color-mix(in oklch, var(--syntax-addition) 14%, transparent); }
.dia-code [data-mark='removed'] { background-color: color-mix(in oklch, var(--syntax-deletion) 14%, transparent); }
```

The gutter rule keeps the declarations of today's `pre.th-code--line-numbers .th-line::before` rule. `.typeset pre { color: var(--syntax-fg) }` stays. Only `--syntax-fg`, `--syntax-addition` and `--syntax-deletion` remain, in both `:root` and `.dark`; the other `--syntax-*` roles are deleted.

## Plumbing

- Every export in `dia-highlight` gets a JSDoc stating its inputs, outputs and when to call it.
- `package.json`: remove `@tanstack/highlight`; add `shiki` and `@shikijs/stream` at exact versions.
- `tsconfig.web.json`: add `plugins/dia-highlight/highlight.ts`, `shiki-highlighter.ts` and `line-tokenizer.ts`, and remove `plugins/dia-markdown/highlighter.ts`. Its `plugins/**/renderer.ts` and `plugins/**/*.tsx` globs cover the rest. `tsconfig.plugin-exports.json`: add `plugins/dia-highlight/highlight.ts`; ADR-0059 and `plugin-exports.test.ts` require an exported file in both. `tsconfig.node.json` needs no change.
- `vitest.config.ts` and the `electron.vite.config.ts` renderer block need no alias: `@dia-plugin/*` already covers the new plugin (checked during implementation).

## Docs

- New ADR-0095, "Highlight code with Shiki's stream tokenizer in a `dia-highlight` plugin". It supersedes ADR-0094's highlighter choice and the theming entry's `--syntax-*` decision: token colours are github-light and github-dark values carried as `--shiki-*` variables, and only `--syntax-fg`, `--syntax-addition` and `--syntax-deletion` remain. ADR-0094's status becomes "accepted, amended by ADR-0095"; `docs/adr/README.md` gets the 0095 row and the 0094 status.
- `docs/reasoning/2026-07-18-light-dark-system-theming.md`: the syntax bullet and its Implication paragraph are rewritten to match ADR-0095.
- `.impeccable/design-full.md:163` and the DESIGN.md text it comes from: code highlighting uses Shiki's github-light and github-dark colours.
- `docs/designs/react-markdown-renderer.md`: its highlighter lines point to this spec.
- A `docs/reasoning/` entry, indexed in `docs/REASONING.md`: the trailing `\n` from `mdast-util-to-hast`, `htmlStyle` not `color` with `defaultColor: false`, the flat token array split on `\n` tokens, and the JS engine's strict default.

## Tests

- `line-tokenizer.test.ts`: chunks split mid-line give the same lines as one chunk; a block comment opened in an early chunk colours a line in a later chunk; finished lines are not re-tokenized (S4); a language change or a non-prefix code resets; `sync` twice with the same code changes nothing; two `sync` calls started together on an unloaded language give the same lines as one call with the final code, and the second call does not reset; a rejected `enqueue` makes the next `sync` reset.
- `code-block.test.tsx`: line numbers, marks, the CSS variables on each token of a highlighted fence and no `color` (S1, S2); plain text for an unknown language.
- `fence-marks.test.ts`: `{2}`, `{1,3-4}`, `[!code ++/--]` in `//`, `#` and `<!-- -->` forms, a marker on the unfinished last line, a finished last line ending in ` */`, `/`, `#` or `<` kept as written, a range past the last line clamped, and feeding a marker line character by character changes no line but the last (S3).
- `markdown-view.test.tsx`: renders with `useProvided(HighlightKey)` returning the real `CodeBlock` built from a real highlighter, and waits for highlighted tokens with `findBy*`. The TanStack assertions change to the new attributes. With no highlighter provided, the plain fallback is shown.

## Skills during implementation

`effect-ts` (renderer setup, logging), `testing-principles` (all tests), and `impeccable` (the CSS in `index.css`).

## Refinement Record

### Round 1

| Finding | Tag | Outcome |
| --- | --- | --- |
| B1 `mdast-util-to-hast` appends `\n` to code, so the prefix check fails on every token | blocker | Applied: `MarkdownCodeBlock` removes it (verified `lib/handlers/code.js:18`) |
| B2 tokens carry `htmlStyle`, the stream returns a flat array with `\n` tokens | blocker | Applied: `Token.style` from `htmlStyle`, `sync` splits on `\n` |
| B3 async `enqueue` and CQS in `append` | blocker | Applied: `sync` command + `lines()`/`tail()` queries; `CodeBlock` syncs in an effect |
| M1 font-style variables ignored | major | Applied: CSS sets font-style, font-weight and text-decoration variables |
| M2 async tests and how `HighlightKey` is provided | major | Applied: Tests section |
| M3 JS engine throws on unconvertible patterns | major | Applied: `forgiving: true`, rejected `enqueue` caught |
| M4 partial language ids while streaming | major | Applied: unknown id → `'text'` without logging; a language change resets |
| M5 marker stripping breaks append-only | major | Applied: strip on every line, hide partial fragment, accept reset; S4 tested without notation |
| M6 theming reasoning entry reversed | major | Applied: ADR-0095 supersedes it; entry rewritten |
| M7 `.impeccable/design-full.md`, ADR index, new reasoning entry | major | Applied |
| Strategic programming: goal 3 untestable in PR 1 | major | Applied: moved to Non-goals (PR 2) |
| Information hiding: `code` prop described tokenizer mechanics | major | Applied: prop doc rewritten |
| m1 `dataMeta` wording; `language-*` already allowed | minor | Applied |
| m2 instance identity under react-markdown keys | minor | No change needed (confirms the design) |
| m3 `isHighlight`, tsconfig, package.json, themes import, `.dia-code` markup, ellipsis CSS, `data-token` | minor | Applied (themes later imported from `@shikijs/themes/<name>` per Shiki's best-performance guide) |
| m4 spread of a very large chunk can throw `RangeError` | minor | Deferred to PR 2, which chooses the chunk size |
| m5 logging in a component; Clock/Duration | minor | Applied |
| m6 comment in CSS sample | minor | Applied |
| m7 skills | minor | Applied |
| Names: `Shiki`/`createShiki`, `load` | minor | Applied: `createShikiHighlighter`, `resolveLanguage` |
| Marks map identity in effects | minor | Applied: "read during render only" |

### Round 2

| Finding | Tag | Outcome |
| --- | --- | --- |
| B1 `enqueue` returns `{ recall, stable, unstable }` | blocker | Applied |
| B2 `now` undefined, load failure not handled | blocker | Applied: `catchCause` + second `Clock` read |
| M1 `sync` then `lines()`/`tail()` is temporal decomposition; covered code not exposed | major | Applied: `sync` returns a `Tokenized` snapshot |
| M2 how plain text beyond state is drawn | major | Applied |
| M3 `sync` re-entrancy appends a suffix twice | major | Applied: covered code updated synchronously with `enqueue`; test added |
| M4 `resolveLanguage` has no highlighter; `ShikiHighlighter`, `codeBlockFor`, constructor undefined | major | Applied: `ShikiHighlighter.ensureLanguage`, `new LineTokenizer(highlighter)`, `codeBlockFor` |
| M5 tsconfig plumbing | major | Applied |
| m1 `plugin.json` fields | minor | Applied |
| m2 logging inside Promise code | minor | Applied: `sync` and `ensureLanguage` return `Effect`s |
| m3 `--ink` for the highlighted line; `.typeset pre` colour rule stays | minor | Applied |
| m4 why `Highlight` is an object | minor | Applied |
| m5 export `Token`, `Line`, `Tokenized` with JSDoc | minor | Applied |
| m6 `React.memo` on `HighlightedLine` | minor | Applied |
| m7 chunk count unverified | minor | Applied: checked during implementation |

### Round 3

| Finding | Tag | Outcome |
| --- | --- | --- |
| 1 `CodeBlock` compares the prop with the resolved language | blocker | Applied: `Tokenized.language` is the language as passed |
| 2 re-entrancy guarantee contradicts awaiting `ensureLanguage` first | blocker | Applied: one-permit semaphore, memoized loads, test rewritten |
| 3 a rejected `enqueue` leaves stale state | major | Applied: discard the tokenizer, covered `''` |
| 4 snapshot immutability and per-call `covered` | major | Applied |
| 5 `recall` and the empty suffix | minor | Applied |
| 6 trailing segment after the last `
` | minor | Applied |
| 7 a completed marker resets and blanks the block | minor | Applied differently: `LineTokenizer` keeps the finished lines when only the last line changes, so removing a completed marker re-tokenizes one line and no reset happens. (A first version hid every trailing prefix of a marker; code review found that it cut ` */`, `/` and `#` from the end of finished fences.) |
| 8 key rule for `HighlightedLine` | minor | Applied |
| 9 JSDoc on every export | minor | Applied |
| 10 CQS in `sync` and `ensureLanguage` | minor | Applied: stated as deliberate in the JSDoc; the name `ensureLanguage` is kept because it says the language is loaded |
| 11 lazy `LineTokenizer` creation | minor | Applied |
| 12 S2 test wording | minor | Applied |

Round budget (medium, 3) spent. No escalated findings.
