# What Shiki's stream tokenizer and react-markdown hand a code block

**Date:** 2026-12-05

## Context

`dia-highlight` (ADR-0095) feeds a growing code fence to `@shikijs/stream` 4.6.0's `ShikiStreamTokenizer` and draws the tokens itself. Four details of the libraries decided how `LineTokenizer` and `MarkdownCodeBlock` are written; each one broke a first draft.

## Reasoning / Learning

- **A fence's code text ends in one extra `\n`.** `mdast-util-to-hast` builds the `<code>` text as `node.value + '\n'` (`lib/handlers/code.js:18`). Passed on as is, every streamed update ends in a newline, the last line counts as finished, and the next update no longer starts with the code already covered, so the tokenizer starts again. `MarkdownCodeBlock` removes that one `\n` before anything else.
- **The fence meta does not survive sanitising.** `mdast-util-to-hast` puts ```` ```ts {2} ````'s `{2}` in the hast `data.meta`, which `rehype-raw` and `rehype-sanitize` drop. `remarkFenceMeta` copies it to `hProperties.dataMeta`, and the sanitize schema allows `dataMeta` on `code`.
- **With `defaultColor: false` the colours are in `htmlStyle`, not `color`.** A token from a two-theme tokenizer has `color: undefined`; its `htmlStyle` holds `--shiki-light`, `--shiki-dark` and, where a theme sets them, `--shiki-light-font-style` and the other font variables. A plain-text token's `htmlStyle` is `{}`.
- **`enqueue` returns a flat token array.** It returns `{ recall, stable, unstable }`. `stable` holds every newly finished line in one array, each line ended by a token whose `content` is `'\n'`; `unstable` is the whole unfinished last line and replaces the previous `unstable`. `recall` is the previous `unstable` length, for renderers that append tokens to the DOM; a renderer that redraws the last line ignores it. `enqueue` is `async`, but its body runs synchronously, so the tokenizer's state has changed when the call returns; `LineTokenizer` therefore records the covered code at call time and runs one `sync` at a time behind a semaphore.
- **The JavaScript regex engine is strict by default.** `createJavaScriptRegexEngine()` throws on a grammar pattern it cannot convert. `forgiving: true` skips such patterns, so the grammar loads and highlights a little less.
- **An unloaded language rejects.** The constructor only stores its options; `enqueue` calls `highlighter.codeToTokens` with the `lang`, which throws for a language `loadLanguage` has not loaded, so the returned promise rejects. `ensureLanguage` loads it first and answers `'text'`, which needs no loading, for an unknown id.

## Implication

A new consumer of `LineTokenizer` (the File panel of #336) passes code without a trailing newline it did not mean, and draws `[...lines, tail]`. Code that reads token colours reads `token.style`, never `color`.
