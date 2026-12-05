import { assert, describe, it } from '@effect/vitest'
import { ShikiStreamTokenizer } from '@shikijs/stream'
import { Effect, Fiber } from 'effect'
import { afterEach, vi } from 'vitest'
import type { Tokenized } from './drawn-lines'
import { LineTokenizer } from './line-tokenizer'
import { createShikiHighlighter } from './shiki-highlighter'
import type { Line } from './tokens'

afterEach(() => {
  vi.restoreAllMocks()
})

const textOf = (line: Line): string => line.map((token) => token.content).join('')

const visibleLines = (tokenized: Tokenized): ReadonlyArray<string> => [
  ...tokenized.lines.map(textOf),
  textOf(tokenized.tail)
]

const tokenizedLines = (tokenized: Tokenized): ReadonlyArray<Line> => [
  ...tokenized.lines,
  tokenized.tail
]

const tokenizeAtOnce = (code: string, language: string) =>
  Effect.gen(function* () {
    const highlighter = yield* createShikiHighlighter
    return yield* new LineTokenizer(highlighter).sync(code, language)
  })

describe('LineTokenizer', () => {
  it.effect(
    'covers code fed in chunks that split lines with the same lines as the code fed at once',
    () =>
      Effect.gen(function* () {
        const code = 'const a = 1\nlet b = "two"\nfunction c() {}'
        const tokenizer = new LineTokenizer(yield* createShikiHighlighter)

        yield* tokenizer.sync(code.slice(0, 7), 'ts')
        yield* tokenizer.sync(code.slice(0, 18), 'ts')
        const streamed = yield* tokenizer.sync(code, 'ts')

        assert.deepStrictEqual(
          tokenizedLines(streamed),
          tokenizedLines(yield* tokenizeAtOnce(code, 'ts'))
        )
        assert.deepStrictEqual(visibleLines(streamed), code.split('\n'))
      })
  )

  it.effect('colours a block comment that spans two chunks as a comment on both lines', () =>
    Effect.gen(function* () {
      const code = '/* opened\nstill comment */ const x = 1'
      const tokenizer = new LineTokenizer(yield* createShikiHighlighter)

      yield* tokenizer.sync('/* opened\nstill', 'ts')
      const streamed = yield* tokenizer.sync(code, 'ts')

      assert.deepStrictEqual(
        tokenizedLines(streamed),
        tokenizedLines(yield* tokenizeAtOnce(code, 'ts'))
      )
    })
  )

  it.effect('does not tokenize a finished line again when more code arrives', () =>
    Effect.gen(function* () {
      const highlighter = yield* createShikiHighlighter
      const tokenizer = new LineTokenizer(highlighter)
      yield* tokenizer.sync('const finished = 1\nlet b', 'ts')
      const codeToTokens = vi.spyOn(highlighter.core, 'codeToTokens')

      yield* tokenizer.sync('const finished = 1\nlet b = 2\nlet c', 'ts')

      const tokenizedText = codeToTokens.mock.calls.map(([text]) => text)
      assert.isTrue(tokenizedText.length > 0)
      assert.isFalse(tokenizedText.some((text) => text.includes('const finished')))
    })
  )

  it.effect(
    'tokenizes only the last line when it changes without extending, as when a marker is removed',
    () =>
      Effect.gen(function* () {
        const highlighter = yield* createShikiHighlighter
        const tokenizer = new LineTokenizer(highlighter)
        const first = yield* tokenizer.sync('const finished = 1\nlet b = 2 // [!code', 'ts')
        const codeToTokens = vi.spyOn(highlighter.core, 'codeToTokens')

        const second = yield* tokenizer.sync('const finished = 1\nlet b = 2', 'ts')

        assert.deepStrictEqual(
          codeToTokens.mock.calls.map(([text]) => text),
          ['let b = 2']
        )
        assert.strictEqual(second.lines[0], first.lines[0])
        assert.deepStrictEqual(
          tokenizedLines(second),
          tokenizedLines(yield* tokenizeAtOnce('const finished = 1\nlet b = 2', 'ts'))
        )
      })
  )

  it.effect('returns the same object for a finished line in every later result', () =>
    Effect.gen(function* () {
      const tokenizer = new LineTokenizer(yield* createShikiHighlighter)
      const first = yield* tokenizer.sync('const a = 1\nlet b', 'ts')
      const second = yield* tokenizer.sync('const a = 1\nlet b = 2\n', 'ts')

      assert.strictEqual(second.lines[0], first.lines[0])
    })
  )

  it.effect('returns the held result without tokenizing when the code has not changed', () =>
    Effect.gen(function* () {
      const highlighter = yield* createShikiHighlighter
      const tokenizer = new LineTokenizer(highlighter)
      const first = yield* tokenizer.sync('const a = 1', 'ts')
      const codeToTokens = vi.spyOn(highlighter.core, 'codeToTokens')

      const second = yield* tokenizer.sync('const a = 1', 'ts')

      assert.strictEqual(second, first)
      assert.strictEqual(codeToTokens.mock.calls.length, 0)
    })
  )

  it.effect('starts again when the code no longer extends what it covered', () =>
    Effect.gen(function* () {
      const tokenizer = new LineTokenizer(yield* createShikiHighlighter)
      yield* tokenizer.sync('const a = 1\nlet b', 'ts')

      const edited = yield* tokenizer.sync('let z = 9', 'ts')

      assert.deepStrictEqual(visibleLines(edited), ['let z = 9'])
      assert.deepStrictEqual(
        tokenizedLines(edited),
        tokenizedLines(yield* tokenizeAtOnce('let z = 9', 'ts'))
      )
    })
  )

  it.effect('tokenizes the code again in the new language when the language changes', () =>
    Effect.gen(function* () {
      const tokenizer = new LineTokenizer(yield* createShikiHighlighter)
      yield* tokenizer.sync('# heading', 'ts')

      const switched = yield* tokenizer.sync('# heading', 'python')

      assert.strictEqual(switched.language, 'python')
      assert.deepStrictEqual(
        tokenizedLines(switched),
        tokenizedLines(yield* tokenizeAtOnce('# heading', 'python'))
      )
    })
  )

  it.effect('draws code in an unknown language as tokens with no colour', () =>
    Effect.gen(function* () {
      const tokenizer = new LineTokenizer(yield* createShikiHighlighter)

      const plain = yield* tokenizer.sync('anything at all', 'not-a-language')

      assert.deepStrictEqual(visibleLines(plain), ['anything at all'])
      assert.isTrue(
        tokenizedLines(plain)
          .flat()
          .every((token) => Object.keys(token.style).length === 0)
      )
    })
  )

  it.effect(
    'answers two calls made at once on a language not yet loaded, each with its own code',
    () =>
      Effect.gen(function* () {
        const tokenizer = new LineTokenizer(yield* createShikiHighlighter)

        const first = yield* Effect.forkChild(tokenizer.sync('fn main', 'rust'))
        const second = yield* Effect.forkChild(tokenizer.sync('fn main() {}', 'rust'))

        assert.deepStrictEqual(visibleLines(yield* Fiber.join(first)), ['fn main'])
        assert.deepStrictEqual(visibleLines(yield* Fiber.join(second)), ['fn main() {}'])
      })
  )

  it.effect(
    'covers nothing after a failed tokenize, and tokenizes the whole code on the next call',
    () =>
      Effect.gen(function* () {
        const tokenizer = new LineTokenizer(yield* createShikiHighlighter)
        yield* tokenizer.sync('const a = 1\n', 'ts')
        vi.spyOn(ShikiStreamTokenizer.prototype, 'enqueue').mockRejectedValueOnce(
          new Error('tokenize failed')
        )

        const failed = yield* tokenizer.sync('const a = 1\nlet b', 'ts')
        const recovered = yield* tokenizer.sync('const a = 1\nlet b = 2', 'ts')

        assert.strictEqual(failed.covered, '')
        assert.deepStrictEqual(
          tokenizedLines(recovered),
          tokenizedLines(yield* tokenizeAtOnce('const a = 1\nlet b = 2', 'ts'))
        )
      })
  )
})
