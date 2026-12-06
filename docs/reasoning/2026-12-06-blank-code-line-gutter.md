# A blank code block line needs `min-height: 1lh` and `vertical-align: top`

**Date:** 2026-12-06

## Context

Issue #364: in a chat message, a fence with a blank line drew the blank line's gutter number on top of the next line's number. `CodeBlock` draws a blank line as an empty `<span data-line="2"></span>` (`plainLine('')` is `[]`), and `.dia-code [data-line]` in the wrapping layout is `display: inline-block` with no minimum height.

## Reasoning / Learning

Measured in the dev build with `getBoundingClientRect().top` of each `[data-line]`, relative to the `pre`, for the fence `first`, blank, blank, `fourth`, `fifth` (line height 18.375px):

| CSS on `.dia-code [data-line]` | Tops of lines 1–5 | Heights of lines 2, 3 |
| --- | --- | --- |
| neither declaration | 9, 41, 59, 64, 83 | 0, 0 |
| `min-height: 1lh` only | 9, 28, 51, 75, 93 | 18, 18 |
| `vertical-align: top` only | 9, 28, 46, 64, 83 | 0, 0 |
| both | 9, 28, 46, 64, 83 | 18, 18 |

An empty inline-block has no line box, so its baseline is its bottom margin edge. With `min-height` alone the box sits on the baseline and the line's descent adds about 5px below each blank line. `vertical-align: top` alone spaces the rows correctly through the strut, but leaves the blank span 0px tall, so a `data-mark` background on a blank line draws nothing. Both declarations together give every line one row of exactly one line height. Lines with text keep the same tops with or without the two declarations.

`.dia-code[data-nowrap] [data-line]` is `display: block` with `min-height: 20px`, so neither declaration changes it.

## Implication

Keep both declarations on `.dia-code [data-line]`. A jsdom test cannot observe this layout; check it in the running app by measuring `[data-line]` tops in a fence with blank lines.
