import { type Line, splitLines } from './tokens'

/**
 * What a tokenizer holds for a block of code: the code it covered, the language as passed in, the
 * finished lines and the unfinished last line. A finished `Line` is the same object in every later
 * result for the same block until the tokenizer starts again.
 */
export interface Tokenized {
  readonly covered: string
  readonly language: string | undefined
  readonly lines: ReadonlyArray<Line>
  readonly tail: Line
}

/** A {@link Tokenized} that covers nothing: the state to draw before the first result. */
export const EMPTY_TOKENIZED: Tokenized = { covered: '', language: undefined, lines: [], tail: [] }

/**
 * `held` without its unfinished last line: the covered code up to and including its last `\n`, and
 * the finished lines. Use it to tell whether new code keeps the finished lines.
 */
export const withoutTail = (held: Tokenized): Tokenized => ({
  ...held,
  covered: held.covered.slice(0, held.covered.lastIndexOf('\n') + 1),
  tail: []
})

/** `text` as one line of a single uncoloured token, or no token when `text` is empty. */
export const plainLine = (text: string): Line => (text === '' ? [] : [{ content: text, style: {} }])

const reusablePart = (held: Tokenized, code: string): Tokenized => {
  if (code.startsWith(held.covered)) return held
  const finished = withoutTail(held)
  return code.startsWith(finished.covered) ? finished : EMPTY_TOKENIZED
}

/**
 * The lines to draw for `code` in `language`, given the latest tokenized result `held` for the same
 * block: its tokenized lines while `code` keeps the lines it finished in the same language (and its
 * last line too while `code` extends it), followed by the rest of `code` as plain text. The last line
 * of the result is the unfinished one; finished lines keep their identity between calls.
 */
export const linesToDraw = (
  held: Tokenized,
  code: string,
  language: string | undefined
): ReadonlyArray<Line> => {
  const base = held.language === language ? reusablePart(held, code) : EMPTY_TOKENIZED
  const [first = '', ...rest] = splitLines(code.slice(base.covered.length))
  const tail = first === '' ? base.tail : [...base.tail, ...plainLine(first)]
  return [...base.lines, tail, ...rest.map(plainLine)]
}
