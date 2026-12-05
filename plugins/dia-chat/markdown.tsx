import { cn, useProvided } from '@dia/renderer-plugin'
import { MarkdownKey, type MarkdownProps } from '@dia-plugin/dia-markdown/markdown'
import { useContext } from 'react'
import { PaneDirectoryContext } from './pane-directory'

/**
 * Renders `content` with the Markdown renderer `dia-markdown` provides, or as plain text with its
 * line breaks kept while none is provided. `className` is appended to the wrapper. A relative image
 * path resolves against the {@link PaneDirectoryContext} directory.
 */
export function Markdown({ content, className }: MarkdownProps): React.JSX.Element {
  const Provided = useProvided(MarkdownKey)
  const baseDirectory = useContext(PaneDirectoryContext)
  if (Provided !== undefined)
    return <Provided content={content} className={className} baseDirectory={baseDirectory} />
  return <p className={cn('whitespace-pre-wrap', className)}>{content}</p>
}
