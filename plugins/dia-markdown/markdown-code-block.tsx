import { useProvided } from '@dia/renderer-plugin'
import { HighlightKey } from '@dia-plugin/dia-highlight/highlight'
import { memo } from 'react'
import type { ExtraProps } from 'react-markdown'
import { fenceMarks } from './fence-marks'

type HastElement = NonNullable<ExtraProps['node']>

const codeChild = (pre: HastElement | undefined): HastElement | undefined =>
  pre?.children.find(
    (child): child is HastElement => child.type === 'element' && child.tagName === 'code'
  )

const textOf = (element: HastElement): string =>
  element.children
    .map((child) => {
      if (child.type === 'text') return child.value
      if (child.type === 'element') return textOf(child)
      return ''
    })
    .join('')

const languageOf = (code: HastElement): string | undefined => {
  const classNames = code.properties.className
  if (!Array.isArray(classNames)) return undefined
  const languageClass = classNames.find(
    (name): name is string => typeof name === 'string' && name.startsWith('language-')
  )
  return languageClass?.slice('language-'.length)
}

const metaOf = (code: HastElement): string | undefined => {
  const meta = code.properties.dataMeta
  return typeof meta === 'string' ? meta : undefined
}

const Fence = memo(function Fence({
  text,
  language,
  meta
}: {
  readonly text: string
  readonly language: string | undefined
  readonly meta: string | undefined
}): React.JSX.Element {
  const highlight = useProvided(HighlightKey)
  const marked = fenceMarks(text, meta)
  if (highlight === undefined) {
    return (
      <pre data-language={language}>
        <code>{marked.code}</code>
      </pre>
    )
  }
  return <highlight.CodeBlock code={marked.code} language={language} marks={marked.marks} />
})

/**
 * react-markdown's `pre` component: draws a code fence with the `CodeBlock` that `dia-highlight`
 * provides, with the fence's language, its `{2}` line highlights and its `[!code ++]` and
 * `[!code --]` marks, or as plain code while no highlighter is provided. A `<pre>` from raw HTML
 * that holds no `<code>` is drawn as written.
 */
export function MarkdownCodeBlock({
  node,
  ...props
}: React.ComponentProps<'pre'> & ExtraProps): React.JSX.Element {
  const code = codeChild(node)
  if (code === undefined) return <pre {...props} />
  return (
    <Fence text={textOf(code).replace(/\n$/, '')} language={languageOf(code)} meta={metaOf(code)} />
  )
}
