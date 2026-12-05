import { Effect } from 'effect'
import { type ComponentType, Fragment, useEffect, useRef, useState } from 'react'
import { nextBlockId } from './block-ids'
import { EMPTY_TOKENIZED, linesToDraw, type Tokenized, withoutTail } from './drawn-lines'
import type { CodeBlockProps } from './highlight'
import { HighlightedLine } from './highlighted-line'
import type { CodeTokens, TokenizerClient } from './tokenizer-rpcs'

interface Wanted {
  readonly code: string
  readonly language: string | undefined
}

class FenceSync {
  readonly #client: TokenizerClient
  readonly #onTokens: (held: Tokenized) => void
  readonly #id = nextBlockId()
  #held: Tokenized = EMPTY_TOKENIZED
  #wanted: Wanted | undefined
  #inFlight = false
  #closed = false

  constructor(client: TokenizerClient, onTokens: (held: Tokenized) => void) {
    this.#client = client
    this.#onTokens = onTokens
  }

  request(code: string, language: string | undefined): void {
    this.#wanted = { code, language }
    this.#send()
  }

  close(): void {
    this.#closed = true
    Effect.runFork(this.#client.Forget({ id: this.#id }).pipe(Effect.ignore))
  }

  #send(): void {
    const wanted = this.#wanted
    if (this.#closed || this.#inFlight || wanted === undefined) return
    this.#wanted = undefined
    const held = this.#held
    if (wanted.code === held.covered && wanted.language === held.language) return
    const finished = withoutTail(held)
    const continues = held.language === wanted.language && wanted.code.startsWith(finished.covered)
    const from = continues ? finished.covered.length : 0
    const knownLines = continues ? held.lines.length : 0
    this.#inFlight = true
    const call = this.#client.SyncCode({
      id: this.#id,
      language: wanted.language ?? '',
      from,
      text: wanted.code.slice(from),
      knownLines
    })
    void Effect.runPromise(
      call.pipe(
        Effect.map((tokens) => this.#apply(wanted, knownLines, tokens)),
        Effect.catch((error) =>
          Effect.logWarning('A code block could not be highlighted', { error: String(error) })
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.#inFlight = false
            this.#send()
          })
        )
      )
    )
  }

  #apply(wanted: Wanted, knownLines: number, tokens: CodeTokens): void {
    if (this.#closed) return
    this.#held = {
      covered: wanted.code.slice(0, tokens.covered),
      language: wanted.language,
      lines: tokens.reset
        ? tokens.lines
        : this.#held.lines.slice(0, knownLines).concat(tokens.lines),
      tail: tokens.tail
    }
    this.#onTokens(this.#held)
  }
}

function TokenizedCodeBlock({
  client,
  code,
  language,
  marks
}: CodeBlockProps & { readonly client: TokenizerClient }): React.JSX.Element {
  const sync = useRef<FenceSync | null>(null)
  const [held, setHeld] = useState<Tokenized>(EMPTY_TOKENIZED)

  useEffect(() => {
    const fence = new FenceSync(client, setHeld)
    sync.current = fence
    return () => {
      fence.close()
      sync.current = null
    }
  }, [client])

  useEffect(() => {
    sync.current?.request(code, language)
  }, [code, language])

  return (
    <pre className="dia-code" data-language={language}>
      <code>
        {linesToDraw(held, code, language).map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a line is identified by its line number
          <Fragment key={index}>
            {index > 0 && '\n'}
            <HighlightedLine line={line} number={index + 1} mark={marks?.get(index + 1)} />
          </Fragment>
        ))}
      </code>
    </pre>
  )
}

/**
 * Builds the `CodeBlock` component that draws code highlighted by the tokenizer worker behind
 * `client`. A mounted block whose code grows has only its new lines highlighted; until a line is
 * highlighted it is drawn as plain text.
 */
export const codeBlockFor =
  (client: TokenizerClient): ComponentType<CodeBlockProps> =>
  (props) => <TokenizedCodeBlock {...props} client={client} />
