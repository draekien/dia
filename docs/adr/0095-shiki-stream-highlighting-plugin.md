---
status: "accepted, amended by ADR-0096"
date: 2026-12-05
decision-makers: William Pei
---

# Highlight code with Shiki's stream tokenizer in a `dia-highlight` plugin

## Context and Problem Statement

ADR-0094 highlights code fences with `@tanstack/highlight/remark`. That highlighter tokenizes the whole fence on every streamed update, and its output is hast inside the Markdown tree, so only Markdown can use it. The File panel planned for #336 needs the same highlighting for whole files of up to 50 MB, drawn in a virtualised list, and must not tokenize lines it has already tokenized as the file streams in.

Which highlighter should dia use, and where should it live?

## Decision Drivers

* Tokenize each finished line once while code grows, in a streamed reply and in a streamed file.
* Return tokens per line, so a virtualised viewer can draw any range of lines.
* Recolour code when the theme changes between light and dark without tokenizing again.
* Keep fence line highlights (```` ```ts {2} ````), `[!code ++]`/`[!code --]` notation and line numbers.
* No WebAssembly, so the renderer's Content-Security-Policy does not change.

## Considered Options

* Shiki 4.6 with `@shikijs/stream`'s `ShikiStreamTokenizer` and the JavaScript regular-expression engine, in a new `dia-highlight` plugin.
* Keep `@tanstack/highlight`, and tokenize again on every update.
* Lezer (CodeMirror's parser).

## Decision Outcome

Chosen option: "Shiki with `ShikiStreamTokenizer` in `dia-highlight`", because it is the only option that tokenizes appended text without tokenizing finished lines again and returns tokens for both themes at once.

* `dia-highlight` provides `HighlightKey` (`plugins/dia-highlight/highlight.ts`): a `CodeBlock` component taking `code`, `language` and `marks`. A reader that finds nothing provided draws plain code.
* Themes are `github-light` and `github-dark` with `defaultColor: false`. Each token carries `--shiki-light` and `--shiki-dark` (and font variables) in its inline style, and `src/renderer/src/index.css` picks one by the `.dark` class. This supersedes the `--syntax-*` token roles of `docs/reasoning/2026-07-18-light-dark-system-theming.md`: only `--syntax-fg`, `--syntax-addition` and `--syntax-deletion` remain.
* The setup follows Shiki's best-performance guide (https://shiki.style/guide/best-performance): one highlighter, disposed when the plugin's scope closes; fine-grained imports (`shiki/core`, `shiki/engine/javascript`, and the two themes from `@shikijs/themes/<name>`); the JavaScript engine; languages loaded on first use from `shiki/langs`, with an unknown language drawn as plain text. Pre-compiled languages are not used, because Shiki's regex-engines guide says they are not yet supported.
* Tokenizing runs on the renderer's main thread for code fences. The File panel (#336, PR 2) moves it into a Web Worker, as the guide recommends, because it tokenizes files of up to 50 MB.
* Fence syntax stays in `dia-markdown`: `{2}` and `[!code ++/--]` become line marks there (`fence-marks.ts`), so a file opened in the File panel shows such a comment as written.
* This amends ADR-0094's highlighter choice. Its Markdown pipeline (react-markdown, `rehype-raw`, `rehype-sanitize`) is unchanged; fences reach the highlighter through a `pre` component instead of a remark plugin.

### Consequences

* Good, because a streamed fence tokenizes only its unfinished last line and the new lines on each update.
* Good, because a theme switch recolours code through CSS alone.
* Good, because the File panel (#336) can reuse `LineTokenizer` and `HighlightedLine`.
* Bad, because the build has 244 language chunks, 10.7 MB unpacked, in `out/renderer/assets`. Each loads only when used.
* Bad, because code is plain until Shiki and the fence's language have loaded.
* Bad, because the JavaScript engine fails on a few grammars' regular expressions; `forgiving: true` skips those patterns, so such a language highlights less.

## Pros and Cons of the Options

### Shiki with `ShikiStreamTokenizer`

* Good, because `enqueue(chunk)` returns the newly finished lines as `stable` tokens and the last line as `unstable` tokens.
* Good, because its TextMate grammars are the ones VS Code uses, so colours match the editor.
* Bad, because the React renderer in `@shikijs/stream` uses inline colours and is not virtualised, so dia draws the tokens itself.

### Keep `@tanstack/highlight`

* Good, because it needs no work.
* Bad, because it tokenizes the whole fence on each update (about 40 ms per MB measured), which a 50 MB file cannot afford.
* Bad, because its output is hast with classes, not tokens per line.

### Lezer

* Good, because it can highlight an arbitrary range of lines incrementally.
* Bad, because 9 of the 27 languages dia's fences used have only legacy CodeMirror modes in Lezer.

## More Information

Design: the `dia-highlight` design spec (deleted, in git history). Amends ADR-0094. Findings: `docs/reasoning/2026-12-05-shiki-stream-tokens.md`.
