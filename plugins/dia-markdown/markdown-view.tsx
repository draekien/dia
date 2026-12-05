import { cn } from '@dia/renderer-plugin'
import { remarkHighlightCodeBlocks } from '@tanstack/highlight/remark'
import { memo, useMemo } from 'react'
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { highlighter } from './highlighter'
import { MarkdownImage, urlTransformFor } from './markdown-images'
import { remarkTrimStreamingPlaceholder } from './remark-trim-streaming-placeholder'
import { sanitizeSchema } from './sanitize-schema'

const typesetClassName = 'typeset typeset-docs max-w-[75ch]'

const remarkPlugins: Options['remarkPlugins'] = [
  remarkGfm,
  remarkTrimStreamingPlaceholder,
  [remarkHighlightCodeBlocks, { highlighter, lineNumbers: true }]
]

const clobberPrefix = sanitizeSchema.clobberPrefix ?? ''

const rehypePlugins: Options['rehypePlugins'] = [rehypeRaw, [rehypeSanitize, sanitizeSchema]]

function MarkdownLink({
  node: _node,
  href,
  ...props
}: React.ComponentProps<'a'> & ExtraProps): React.JSX.Element {
  if (href?.startsWith('#')) return <a {...props} href={`#${clobberPrefix}${href.slice(1)}`} />
  return <a {...props} href={href} target="_blank" rel="noreferrer" />
}

const components: Components = { a: MarkdownLink, img: MarkdownImage }

/**
 * Renders a string of Markdown as dia's standard prose block: the shared
 * `typeset` styling, syntax-highlighted code with line numbers, links
 * opening in a new tab, sanitised inline HTML, remote images that load only after the user clicks
 * them, and image files on the user's disk drawn inline. Pass the raw markdown `content`, which
 * may be a partially streamed response; `className` appends to the typeset wrapper for
 * context-specific spacing or colour; `baseDirectory` is the directory a relative image path is
 * resolved against, and without it only absolute image paths are drawn.
 */
export const Markdown = memo(function Markdown({
  content,
  className,
  baseDirectory = ''
}: {
  content: string
  className?: string
  baseDirectory?: string
}): React.JSX.Element {
  const urlTransform = useMemo(() => urlTransformFor(baseDirectory), [baseDirectory])
  return (
    <div className={cn(typesetClassName, className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={urlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
