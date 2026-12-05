import { Effect } from 'effect'
import { type ComponentType, Fragment, useEffect, useRef, useState } from 'react'
import type { CodeBlockProps } from './highlight'
import { HighlightedLine } from './highlighted-line'
import { type Line, LineTokenizer, type Tokenized } from './line-tokenizer'
import type { ShikiHighlighter } from './shiki-highlighter'

const NOTHING: Tokenized = { covered: '', language: undefined, lines: [], tail: [] }

const plainLine = (text: string): Line => (text === '' ? [] : [{ content: text, style: {} }])

const linesToDraw = (
  code: string,
  language: string | undefined,
  held: Tokenized
): ReadonlyArray<Line> => {
  const usable = held.language === language && code.startsWith(held.covered)
  const base = usable ? held : NOTHING
  const [first = '', ...rest] = code.slice(base.covered.length).split('\n')
  const tail = first === '' ? base.tail : [...base.tail, ...plainLine(first)]
  return [...base.lines, tail, ...rest.map(plainLine)]
}

function ShikiCodeBlock({
  highlighter,
  code,
  language,
  marks
}: CodeBlockProps & { readonly highlighter: ShikiHighlighter }): React.JSX.Element {
  const tokenizer = useRef<LineTokenizer | null>(null)
  const [held, setHeld] = useState<Tokenized>(NOTHING)

  useEffect(() => {
    tokenizer.current ??= new LineTokenizer(highlighter)
    let cancelled = false
    void Effect.runPromise(tokenizer.current.sync(code, language)).then((tokenized) => {
      if (!cancelled) setHeld(tokenized)
    })
    return () => {
      cancelled = true
    }
  }, [highlighter, code, language])

  return (
    <pre className="dia-code" data-language={language}>
      <code>
        {linesToDraw(code, language, held).map((line, index) => (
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
 * Builds the `CodeBlock` component that draws code with `highlighter`. Each mounted block keeps its
 * own tokenizer, so a block whose code grows highlights only the new lines; until a line is
 * highlighted it is drawn as plain text.
 */
export const codeBlockFor =
  (highlighter: ShikiHighlighter): ComponentType<CodeBlockProps> =>
  (props) => <ShikiCodeBlock {...props} highlighter={highlighter} />
