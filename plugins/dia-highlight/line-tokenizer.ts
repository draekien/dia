import { ShikiStreamTokenizer } from '@shikijs/stream'
import { Data, Effect, Semaphore } from 'effect'
import type { ThemedToken } from 'shiki/core'
import { PLAIN_TEXT, type ShikiHighlighter, THEMES } from './shiki-highlighter'

/**
 * A highlighted token: its text, and the inline style that holds its light and dark colours as
 * `--shiki-light` and `--shiki-dark` (and font variables where a theme sets them). A plain-text token
 * has an empty style.
 */
export interface Token {
  readonly content: string
  readonly style: Readonly<Record<string, string>>
}

/** One line of tokens, without its newline. */
export type Line = ReadonlyArray<Token>

/**
 * One {@link LineTokenizer.sync} call's result: the code it covered, the language as passed to
 * `sync`, the finished lines and the unfinished last line. A finished `Line` is the same object in
 * every later result of the same tokenizer until it resets.
 */
export interface Tokenized {
  readonly covered: string
  readonly language: string | undefined
  readonly lines: ReadonlyArray<Line>
  readonly tail: Line
}

class TokenizeFailed extends Data.TaggedError('TokenizeFailed')<{ readonly cause: unknown }> {}

/** A {@link Tokenized} that covers nothing: the state to draw before the first `sync` result. */
export const EMPTY_TOKENIZED: Tokenized = { covered: '', language: undefined, lines: [], tail: [] }

const plainLine = (text: string): Line => (text === '' ? [] : [{ content: text, style: {} }])

/**
 * The lines to draw for `code` in `language`, given the latest result `held` of a
 * {@link LineTokenizer}: its tokenized lines while `code` extends what it covered in the same
 * language, followed by the rest of `code` as plain text. The last line of the result is the
 * unfinished one; finished lines keep their identity between calls.
 */
export const linesToDraw = (
  held: Tokenized,
  code: string,
  language: string | undefined
): ReadonlyArray<Line> => {
  const base = held.language === language && code.startsWith(held.covered) ? held : EMPTY_TOKENIZED
  const [first = '', ...rest] = code.slice(base.covered.length).split('\n')
  const tail = first === '' ? base.tail : [...base.tail, ...plainLine(first)]
  return [...base.lines, tail, ...rest.map(plainLine)]
}

const tokenOf = (token: ThemedToken): Token => ({
  content: token.content,
  style: token.htmlStyle ?? {}
})

const finishedLines = (stable: ReadonlyArray<ThemedToken>): Array<Line> => {
  const lines: Array<Line> = []
  let line: Array<Token> = []
  for (const token of stable) {
    if (token.content === '\n') {
      lines.push(line)
      line = []
    } else {
      line.push(tokenOf(token))
    }
  }
  return lines
}

/**
 * Tokenizes code that grows, such as a fence in a streamed reply, highlighting each finished line
 * once. Create one per block of code with the loaded {@link ShikiHighlighter}, and call
 * {@link LineTokenizer.sync} with the full code each time it changes.
 */
export class LineTokenizer {
  readonly #highlighter: ShikiHighlighter
  readonly #permit = Semaphore.makeUnsafe(1)
  #stream: ShikiStreamTokenizer | undefined
  #language = PLAIN_TEXT
  #held: Tokenized = EMPTY_TOKENIZED

  constructor(highlighter: ShikiHighlighter) {
    this.#highlighter = highlighter
  }

  /**
   * Makes the tokenizer cover exactly `code` in `language` and returns what it then holds. Command
   * and query in one call by design: the result reflects exactly this call's code. Calls run one at a
   * time in call order. When `code` extends the covered code in the same language, only the new text
   * is tokenized; otherwise the tokenizer starts again. It never fails: code it cannot tokenize comes
   * back with nothing covered, for the caller to draw plain.
   */
  sync(code: string, language: string | undefined): Effect.Effect<Tokenized> {
    return this.#permit.withPermit(this.#syncHeld(code, language))
  }

  #syncHeld = Effect.fnUntraced(function* (
    this: LineTokenizer,
    code: string,
    language: string | undefined
  ) {
    const resolved = yield* this.#highlighter.ensureLanguage(language)
    const current = this.#stream
    const continues =
      current !== undefined && resolved === this.#language && code.startsWith(this.#held.covered)
    if (continues && code.length === this.#held.covered.length) {
      if (this.#held.language !== language) this.#held = { ...this.#held, language }
      return this.#held
    }
    if (!continues && this.#held.covered !== '')
      yield* Effect.logDebug('Restarted a code tokenizer', { language: resolved })
    const stream = continues ? current : this.#restart(resolved)
    const before: Tokenized = continues ? this.#held : EMPTY_TOKENIZED
    return yield* Effect.tryPromise({
      try: () => stream.enqueue(code.slice(before.covered.length)),
      catch: (cause) => new TokenizeFailed({ cause })
    }).pipe(
      Effect.map((result) => {
        this.#held = {
          covered: code,
          language,
          lines: before.lines.concat(finishedLines(result.stable)),
          tail: result.unstable.map(tokenOf)
        }
        return this.#held
      }),
      Effect.catchTag('TokenizeFailed', ({ cause }) =>
        Effect.logWarning('A code block could not be tokenized and is drawn as plain text', {
          language: resolved,
          cause
        }).pipe(Effect.map(() => this.#discard(language)))
      ),
      Effect.uninterruptible
    )
  })

  #restart(language: string): ShikiStreamTokenizer {
    this.#language = language
    this.#stream = new ShikiStreamTokenizer({
      highlighter: this.#highlighter.core,
      lang: language,
      themes: THEMES,
      defaultColor: false
    })
    return this.#stream
  }

  #discard(language: string | undefined): Tokenized {
    this.#stream = undefined
    this.#held = { ...EMPTY_TOKENIZED, language }
    return this.#held
  }
}
