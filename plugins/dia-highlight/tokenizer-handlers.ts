import { Effect } from 'effect'
import { EMPTY_TOKENIZED, type Tokenized } from './drawn-lines'
import { languageOfPath } from './languages'
import { LineTokenizer } from './line-tokenizer'
import { createShikiHighlighter, type ShikiHighlighter } from './shiki-highlighter'
import {
  type CodeTokens,
  type DocumentTokens,
  TokenizerLoadFailed,
  TokenizerRpcs
} from './tokenizer-rpcs'

interface Fence {
  readonly tokenizer: LineTokenizer
  previous: Tokenized
}

interface Document {
  readonly tokenizer: LineTokenizer
  readonly language: string | undefined
  covered: string
  lineCount: number
}

const syncFence = (
  fence: Fence,
  payload: {
    readonly language: string
    readonly from: number
    readonly text: string
    readonly knownLines: number
  }
) =>
  Effect.gen(function* () {
    const { language, from, text, knownLines } = payload
    const previous = fence.previous
    if (from > previous.covered.length)
      yield* Effect.logWarning('A fence sync started past the code the worker holds', {
        from,
        covered: previous.covered.length
      })
    const code = previous.covered.slice(0, from) + text
    const result = yield* fence.tokenizer.sync(code, language)
    fence.previous = result
    const reset =
      knownLines === 0 ||
      result.lines.length < knownLines ||
      result.lines[knownLines - 1] !== previous.lines[knownLines - 1]
    const tokens: CodeTokens = {
      reset,
      covered: result.covered.length,
      lines: reset ? result.lines : result.lines.slice(knownLines),
      tail: result.tail
    }
    return tokens
  })

const appendToDocument = (document: Document, text: string, final: boolean) =>
  Effect.gen(function* () {
    const result = yield* document.tokenizer.sync(document.covered + text, document.language)
    document.covered = result.covered
    if (result.lines.length < document.lineCount) {
      yield* Effect.logWarning('A document tokenizer lost its lines', {
        held: document.lineCount,
        now: result.lines.length
      })
      document.lineCount = result.lines.length
      const lost: DocumentTokens = { lines: [], lineCount: document.lineCount }
      return lost
    }
    const finished = result.lines.slice(document.lineCount)
    const lines = final ? [...finished, result.tail] : finished
    document.lineCount += lines.length
    const tokens: DocumentTokens = { lines, lineCount: document.lineCount }
    return tokens
  })

/**
 * The tokenizer worker's handlers for `TokenizerRpcs`, holding one `LineTokenizer` per fence or
 * document id. Shiki loads on the first call. Provide it to an `RpcServer` layer; the worker entry
 * serves it over the worker protocol, and tests serve it in process with `RpcTest.makeClient`.
 */
export const TokenizerHandlers = TokenizerRpcs.toLayer(
  Effect.gen(function* () {
    const highlighter = yield* Effect.cached(
      createShikiHighlighter.pipe(
        Effect.tap(() => Effect.logInfo('Tokenizer worker loaded Shiki')),
        Effect.mapError((error) => new TokenizerLoadFailed({ message: String(error.cause) }))
      )
    )
    const fences = new Map<number, Fence>()
    const documents = new Map<number, Document>()
    const withShiki = <A>(use: (shiki: ShikiHighlighter) => Effect.Effect<A>): Effect.Effect<A> =>
      highlighter.pipe(Effect.flatMap(use), Effect.orDie)

    return {
      Ready: () =>
        highlighter.pipe(
          Effect.tapError((error) =>
            Effect.logError('Tokenizer worker could not load Shiki', error.message)
          ),
          Effect.asVoid
        ),
      SyncCode: ({ id, ...payload }) =>
        withShiki((shiki) => {
          const fence = fences.get(id) ?? {
            tokenizer: new LineTokenizer(shiki),
            previous: EMPTY_TOKENIZED
          }
          fences.set(id, fence)
          return syncFence(fence, payload)
        }),
      AppendDocument: ({ id, path, text, final }) =>
        withShiki((shiki) => {
          const existing = documents.get(id)
          const document = existing ?? {
            tokenizer: new LineTokenizer(shiki),
            language: languageOfPath(path),
            covered: '',
            lineCount: 0
          }
          if (existing === undefined) documents.set(id, document)
          return appendToDocument(document, text, final)
        }),
      Forget: ({ id }) =>
        Effect.sync(() => {
          fences.delete(id)
          documents.delete(id)
        })
    }
  })
)
