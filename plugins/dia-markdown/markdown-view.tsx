import { cn, resolveLocalPath } from '@dia/renderer-plugin'
import { createContext, memo, useContext, useMemo } from 'react'
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { type FileReference, fileReferenceOf } from './file-references'
import { MarkdownCodeBlock } from './markdown-code-block'
import { MarkdownImage, urlTransformFor } from './markdown-images'
import { remarkFenceMeta } from './remark-fence-meta'
import { remarkFileReferences } from './remark-file-references'
import { remarkTrimStreamingPlaceholder } from './remark-trim-streaming-placeholder'
import { sanitizeSchema } from './sanitize-schema'

const typesetClassName = 'typeset typeset-docs max-w-[75ch]'

const remarkPlugins: Options['remarkPlugins'] = [
  remarkGfm,
  remarkTrimStreamingPlaceholder,
  remarkFenceMeta,
  remarkFileReferences
]

const clobberPrefix = sanitizeSchema.clobberPrefix ?? ''

const rehypePlugins: Options['rehypePlugins'] = [rehypeRaw, [rehypeSanitize, sanitizeSchema]]

type OpenFile = (path: string, line: number | undefined) => void

interface FileOpener {
  readonly baseDirectory: string
  readonly onOpenFile: OpenFile | undefined
}

const FileOpenerContext = createContext<FileOpener>({ baseDirectory: '', onOpenFile: undefined })

interface FileTarget {
  readonly reference: FileReference
  readonly href: string
  readonly onOpenFile: OpenFile
}

const fileUrlOf = (absolutePath: string): string => {
  const forward = absolutePath.replaceAll('\\', '/')
  const rooted = forward.startsWith('/') ? forward : `/${forward}`
  return `file://${encodeURI(rooted).replace(/[?#]/g, encodeURIComponent)}`
}

const useFileTarget = (node: ExtraProps['node']): FileTarget | undefined => {
  const { baseDirectory, onOpenFile } = useContext(FileOpenerContext)
  const written = node?.properties.dataFileReference
  if (onOpenFile === undefined || typeof written !== 'string') return undefined
  const reference = fileReferenceOf(written, baseDirectory)
  const absolutePath = reference && resolveLocalPath(baseDirectory, reference.path)
  if (reference === undefined || absolutePath === undefined) return undefined
  return { reference, href: fileUrlOf(absolutePath), onOpenFile }
}

function FileLink({
  target: { reference, href, onOpenFile },
  children
}: {
  readonly target: FileTarget
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <a
      href={href}
      data-file-link=""
      title={`Open ${reference.path} in the File panel`}
      onClick={(event) => {
        event.preventDefault()
        onOpenFile(reference.path, reference.line)
      }}
    >
      {children}
    </a>
  )
}

function MarkdownLink({
  node,
  href,
  ...props
}: React.ComponentProps<'a'> & ExtraProps): React.JSX.Element {
  const target = useFileTarget(node)
  if (target !== undefined) return <FileLink target={target}>{props.children}</FileLink>
  if (href?.startsWith('#')) return <a {...props} href={`#${clobberPrefix}${href.slice(1)}`} />
  return <a {...props} href={href} target="_blank" rel="noreferrer" />
}

function MarkdownInlineCode({
  node,
  ...props
}: React.ComponentProps<'code'> & ExtraProps): React.JSX.Element {
  const target = useFileTarget(node)
  const code = <code {...props} />
  return target === undefined ? code : <FileLink target={target}>{code}</FileLink>
}

const components: Components = {
  a: MarkdownLink,
  code: MarkdownInlineCode,
  img: MarkdownImage,
  pre: MarkdownCodeBlock
}

/**
 * Renders a string of Markdown as dia's standard prose block: the shared
 * `typeset` styling, syntax-highlighted code with line numbers, links
 * opening in a new tab, sanitised inline HTML, remote images that load only after the user clicks
 * them, and image files on the user's disk drawn inline, video files as players. Pass the raw
 * markdown `content`, which may be a partially streamed response; `className` appends to the typeset
 * wrapper for context-specific spacing or colour; `baseDirectory` is the directory a relative image
 * or video path is resolved against, and without it only absolute paths are drawn. With `onOpenFile`, a path in
 * inline code (`src/a.ts:12`) or a link to a local file (`[report](out/report.md)`) is drawn as a link
 * that calls `onOpenFile` with the path and line it names.
 */
export const Markdown = memo(function Markdown({
  content,
  className,
  baseDirectory = '',
  onOpenFile
}: {
  content: string
  className?: string
  baseDirectory?: string
  onOpenFile?: OpenFile
}): React.JSX.Element {
  const urlTransform = useMemo(() => urlTransformFor(baseDirectory), [baseDirectory])
  const fileOpener = useMemo(() => ({ baseDirectory, onOpenFile }), [baseDirectory, onOpenFile])
  return (
    <div className={cn(typesetClassName, className)}>
      <FileOpenerContext value={fileOpener}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          urlTransform={urlTransform}
          components={components}
        >
          {content}
        </ReactMarkdown>
      </FileOpenerContext>
    </div>
  )
})
