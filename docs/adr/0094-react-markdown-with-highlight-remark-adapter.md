---
status: "accepted, amended by ADR-0095"
date: 2026-12-05
decision-makers: William Pei
---

# Render Markdown with react-markdown and TanStack Highlight's remark adapter

## Context and Problem Statement

`plugins/dia-markdown` rendered agent replies and pull request bodies with `@tanstack/markdown` 1.0.0 (PR #47). Planned work needs three things that package does not provide:

* #336 turns a file path in a reply into a link. In `@tanstack/markdown` highlighted code reaches React as an HTML string (`dist/react.js:88-93`), so no React component can sit inside a code block, and a component override receives the tag name but not the AST node (`react.js:172`).
* Pull request bodies and release notes (#283) contain HTML such as `<details>`. `@tanstack/markdown` either injects raw HTML unsanitised or shows it as text; a sanitiser is a non-goal of its syntax profile (`docs/core-concepts/syntax-profile.md` in `TanStack/markdown`).
* Bare-URL autolinks needed a hand-written inline parser.

Which Markdown pipeline should `dia-markdown` use?

## Decision Drivers

* AST transforms over text and inline code, for #336.
* Sanitised raw HTML.
* Keep fence metadata line highlights (```` ```ts {2} ````), `[!code ++]`/`[!code --]` notation, line numbers, and the `.th-*` classes mapped to `--syntax-*` colours (`docs/reasoning/2026-07-18-light-dark-system-theming.md`).
* Keep the image policy of ADR-0093 and `docs/reasoning/2026-10-28-untrusted-markdown-urls.md`.

## Considered Options

* react-markdown + remark-gfm + rehype-raw + rehype-sanitize, with `@tanstack/highlight/remark` for code.
* The pipeline used before PR #47: react-markdown + remark-gfm + rehype-highlight + highlight.js.
* Streamdown.
* Keep `@tanstack/markdown`.

## Decision Outcome

Chosen option: "react-markdown with `@tanstack/highlight/remark`", because it is the only option that gives remark/rehype AST plugins, sanitised HTML, and the existing highlighter output unchanged.

* The plugin order is `remark-gfm`, a trailing-placeholder trim for streaming, `remarkHighlightCodeBlocks`, `rehype-raw`, then `rehype-sanitize`. Sanitising runs last, so it sees raw HTML and highlighter output alike.
* Raw HTML is rendered after sanitising in every consumer; `MarkdownProps` has no option to turn it off.
* The sanitize schema is GitHub's default plus the `th-*` classes and `data-line`, `data-language`, `data-title` attributes, with `<style>` stripped. It has no protocol check on `src` and no `picture`/`source` elements, so react-markdown's `urlTransform` alone decides what an image loads.

### Consequences

* Good, because #336 can be a remark plugin, and component overrides receive the hast `node`.
* Good, because `<details>`, `<kbd>` and similar HTML render in replies and pull request bodies.
* Good, because remark-gfm links bare URLs, `www.` addresses and email addresses, and the hand-written autolink parser is gone.
* Bad, because every update still re-parses the whole document, and the unified pipeline costs more per parse than `@tanstack/markdown`. Neither has been measured.
* Bad, because `rehype-sanitize` prefixes every `id` and `name` with `user-content-`, so `MarkdownLink` adds the same prefix to an in-page `#` link, which it also opens without `target="_blank"`. Footnote ids repeat across messages, so in a thread where two messages use `[^1]` a reference scrolls to the first message's footnote.

## Pros and Cons of the Options

### react-markdown + remark-gfm + rehype-raw + rehype-sanitize + `@tanstack/highlight/remark`

* Good, because the remark adapter produces the same hast as before (`tokensToHast`), so `{2}`, `[!code]` and the CSS keep working.
* Bad, because the sanitize schema must allow the highlighter's classes, so raw HTML can also use `th-*` classes. They only change colour.

### react-markdown + rehype-highlight + highlight.js (before PR #47)

* Good, because it was already used in dia.
* Bad, because it has no `[!code ++]`/`[!code --]` notation and uses `.hljs-*` classes, so the theme CSS changes back.

### Streamdown

* Good, because it repairs incomplete Markdown while streaming.
* Bad, because its code blocks use Shiki with inline style variables, against the theming reasoning entry, and its documentation lists no line highlight or diff notation.
* Bad, because its default sanitising removes `C:/` image sources.

### Keep `@tanstack/markdown`

* Good, because it needs no work.
* Bad, because of the three limits in the problem statement.

## More Information

Design: `docs/designs/react-markdown-renderer.md`. Related: ADR-0093. ADR-0095 replaces the highlighter: fences are drawn by `dia-highlight` with Shiki, and the sanitize schema no longer allows `th-*` classes.
