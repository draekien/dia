# Why a file link is marked on the mdast and drawn as a button

**Date:** 2026-12-05

## Context

PR 3 of #336 turns a file path in an agent reply (`` `src/a.ts:12` ``, `[report](C:/out/report.md)`) into a link that opens the File panel. The first design read the path from the rendered `<a href>`.

## Reasoning / Learning

- A Windows drive path never reaches an `a` component's `href`. `rehype-sanitize` treats `C:` as a protocol and removes an `href` whose protocol is not in its list (`hast-util-sanitize/lib/schema.js`), and react-markdown's `defaultUrlTransform`, which runs after the rehype plugins, does the same. `[r](C:/out/report.md)` renders an `<a>` with no `href`.
- So `remarkFileReferences` copies each link destination and each path-like inline code value to `data.hProperties.dataFileReference` on the mdast node. `mdast-util-to-hast` copies `hProperties` onto the hast element, and the sanitize schema allows `dataFileReference` on `a` and `code` (the property-name form, as for `dataMeta`). The component reads `node.properties.dataFileReference`.
- A `code` component sees inline code only: dia draws fences through its `pre` component, so `MarkdownInlineCode` needs no fence check.
- Biome's `lint/a11y/useValidAnchor` refuses `<a href="#" onClick>`. The file link is a `<button type="button" data-file-link>` styled as a typeset link in `src/renderer/src/index.css`.

## Implication

Any other feature that needs the original URL of a Markdown link or image (a drive path, an unknown scheme) must read it from the mdast before sanitizing, not from the rendered attribute.
