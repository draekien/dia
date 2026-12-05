import { cn, useProvided } from '@dia/renderer-plugin'
import { FilesKey } from '@dia-plugin/dia-files/files'
import { MarkdownKey, type MarkdownProps } from '@dia-plugin/dia-markdown/markdown'
import { useContext, useMemo } from 'react'
import { PaneDirectoryContext } from './pane-directory'
import { PaneIdContext } from './pane-id'

/**
 * Renders `content` with the Markdown renderer `dia-markdown` provides, or as plain text with its
 * line breaks kept while none is provided. `className` is appended to the wrapper. A relative image
 * path resolves against the {@link PaneDirectoryContext} directory. Inside a {@link PaneIdContext}
 * pane, with `dia-files` loaded, a file path the content names is a link that opens the file in that
 * pane's File panel.
 */
export function Markdown({ content, className }: MarkdownProps): React.JSX.Element {
  const Provided = useProvided(MarkdownKey)
  const files = useProvided(FilesKey)
  const baseDirectory = useContext(PaneDirectoryContext)
  const paneId = useContext(PaneIdContext)
  const onOpenFile = useMemo(
    () =>
      files === undefined || paneId === undefined
        ? undefined
        : (path: string, line: number | undefined) => files.openFile(paneId, path, line),
    [files, paneId]
  )
  if (Provided !== undefined)
    return (
      <Provided
        content={content}
        className={className}
        baseDirectory={baseDirectory}
        onOpenFile={onOpenFile}
      />
    )
  return <p className={cn('whitespace-pre-wrap', className)}>{content}</p>
}
