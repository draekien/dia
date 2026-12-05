import { Effect } from 'effect'
import { nextBlockId } from './block-ids'
import type { DocumentLine, HighlightDocument } from './highlight'
import type { DocumentTokens, TokenizerClient } from './tokenizer-rpcs'
import { splitLines } from './tokens'

/** The number of characters of a document that are highlighted; lines starting after them stay plain. */
export const HIGHLIGHT_LIMIT = 2_000_000

/** Options of {@link makeHighlightDocument}. */
export interface HighlightDocumentOptions {
  /** Lines that start before this character are highlighted. Defaults to {@link HIGHLIGHT_LIMIT}. */
  readonly limit?: number
}

const countNewlines = (text: string): number => {
  let count = 0
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) count++
  return count
}

class TokenizerDocument implements HighlightDocument {
  readonly #client: TokenizerClient
  readonly #path: string
  readonly #limit: number
  readonly #id = nextBlockId()
  readonly #lines: Array<DocumentLine> = [{ text: '', tokens: undefined }]
  readonly #listeners = new Set<() => void>()
  #characters = 0
  #linesBeforeLimit: number
  #sentCharacters = 0
  #sentNewlines = 0
  #tokenizedLines = 0
  #calls: Promise<void> = Promise.resolve()
  #version = 0
  #frame: number | undefined
  #finished = false
  #closed = false
  #stopped = false
  #forgotten = false

  constructor(client: TokenizerClient, path: string, limit: number) {
    this.#client = client
    this.#path = path
    this.#limit = limit
    this.#linesBeforeLimit = limit > 0 ? 1 : 0
    Effect.runFork(Effect.logDebug('Opened a highlight document', { path, id: this.#id }))
  }

  readonly append = (text: string): void => {
    if (this.#closed || this.#finished || text === '') return
    this.#addLines(text)
    if (!this.#stopped && this.#sentCharacters < this.#limit) {
      this.#sentCharacters += text.length
      this.#sentNewlines += countNewlines(text)
      this.#send(text, false, this.#sentNewlines)
      if (this.#sentCharacters >= this.#limit) {
        Effect.runFork(
          Effect.logDebug('A highlight document reached its limit', { path: this.#path })
        )
        this.#forget()
      }
    }
    this.#changed()
  }

  readonly finish = (): void => {
    if (this.#closed || this.#finished) return
    this.#finished = true
    if (this.#forgotten) return
    this.#send('', true, this.#sentNewlines + 1)
    this.#forget()
  }

  readonly close = (): void => {
    if (this.#closed) return
    this.#closed = true
    this.#forget()
    this.#listeners.clear()
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame)
    Effect.runFork(
      Effect.logDebug('Closed a highlight document', { path: this.#path, id: this.#id })
    )
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  readonly version = (): number => this.#version

  readonly lineCount = (): number => this.#lines.length

  readonly line = (index: number): DocumentLine =>
    this.#lines[index] ?? { text: '', tokens: undefined }

  #addLines(text: string): void {
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1))
      if (this.#characters + index + 1 < this.#limit) this.#linesBeforeLimit++
    this.#characters += text.length
    const last = this.#lines.pop()?.text ?? ''
    for (const lineText of splitLines(last + text))
      this.#lines.push({ text: lineText, tokens: undefined })
  }

  #send(text: string, final: boolean, expectedLineCount: number): void {
    const call = this.#client.AppendDocument({ id: this.#id, path: this.#path, text, final })
    this.#enqueue(
      call.pipe(
        Effect.map((tokens) => this.#apply(tokens, expectedLineCount)),
        Effect.catch((error) =>
          this.#stop('A highlight document call failed', { error: String(error) })
        )
      )
    )
  }

  #forget(): void {
    if (this.#forgotten) return
    this.#forgotten = true
    this.#enqueue(this.#client.Forget({ id: this.#id }).pipe(Effect.ignore))
  }

  #enqueue(call: Effect.Effect<void>): void {
    this.#calls = this.#calls.then(() =>
      Effect.runPromise(
        call.pipe(
          Effect.catchCause((cause) =>
            this.#stop('A highlight document call died', { cause: String(cause) })
          )
        )
      )
    )
  }

  #apply(tokens: DocumentTokens, expectedLineCount: number): void {
    if (this.#closed || this.#stopped) return
    if (tokens.lineCount !== expectedLineCount) {
      Effect.runFork(
        this.#stop('A highlight document and its worker disagree on the line count', {
          expected: expectedLineCount,
          worker: tokens.lineCount
        })
      )
      return
    }
    for (const line of tokens.lines) {
      const index = this.#tokenizedLines++
      const held = this.#lines[index]
      if (held !== undefined && index < this.#linesBeforeLimit)
        this.#lines[index] = { text: held.text, tokens: line }
    }
    this.#changed()
  }

  #stop(message: string, details: Record<string, unknown>): Effect.Effect<void> {
    this.#stopped = true
    this.#forget()
    return Effect.logWarning(message, { path: this.#path, ...details })
  }

  #changed(): void {
    this.#version++
    if (this.#frame !== undefined || this.#closed) return
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined
      for (const listener of this.#listeners) listener()
    })
  }
}

/**
 * Opens a {@link HighlightDocument} for the file at `path` that is highlighted by the tokenizer worker
 * behind `client`. Lines that start at or after character `limit` are not sent to the worker and stay
 * plain.
 */
export const makeHighlightDocument = (
  client: TokenizerClient,
  path: string,
  options: HighlightDocumentOptions = {}
): HighlightDocument => new TokenizerDocument(client, path, options.limit ?? HIGHLIGHT_LIMIT)
