import { memo } from 'react'
import { plainLine } from './drawn-lines'
import type { CodeLineProps, LineMark } from './highlight'
import type { Line } from './tokens'

/**
 * Draws one line of code: a `data-line` span numbered `number` for the CSS gutter, marked with
 * `mark` when given, holding one `data-token` span per token. The caller puts the newline between
 * lines. Pass the same `line` object while the line is unchanged, so the line is not drawn again.
 */
export const HighlightedLine = memo(function HighlightedLine({
  line,
  number,
  mark
}: {
  readonly line: Line
  readonly number: number
  readonly mark: LineMark | undefined
}): React.JSX.Element {
  return (
    <span data-line={number} data-mark={mark}>
      {line.map((token, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: tokens are positional and never reorder
        <span key={index} data-token="" style={token.style}>
          {token.content}
        </span>
      ))}
    </span>
  )
})

/**
 * Draws one line of a `HighlightDocument` with {@link HighlightedLine}: its tokens, or its text as one
 * plain token while it has none. Pass the same `line` object while the line is unchanged.
 */
export const CodeLine = memo(function CodeLine({
  line,
  number,
  mark
}: CodeLineProps): React.JSX.Element {
  return <HighlightedLine line={line.tokens ?? plainLine(line.text)} number={number} mark={mark} />
})
