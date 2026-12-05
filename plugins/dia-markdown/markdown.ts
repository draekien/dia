import { ServiceKey } from '@dia/plugin'
import type { ComponentType } from 'react'

/**
 * Props of dia's Markdown block. `content` is the raw Markdown, which may be a partially streamed
 * response; `className` is appended to the typeset wrapper for context-specific spacing or colour;
 * `baseDirectory` is the absolute directory a relative image path in `content` is resolved against,
 * so `![chart](out/chart.png)` draws `<baseDirectory>/out/chart.png`. Without it only absolute image
 * paths are drawn.
 */
export interface MarkdownProps {
  readonly content: string
  readonly className?: string
  readonly baseDirectory?: string
  /**
   * Opens a file the Markdown names in inline code or a link destination: `path` as written, except
   * a `file:` URL, whose decoded absolute path is passed; the path is checked to resolve, and a
   * relative path (relative to `baseDirectory`) stays relative. `line` is 1-based. Without it no
   * file links are drawn.
   */
  readonly onOpenFile?: (path: string, line: number | undefined) => void
}

/**
 * dia's Markdown renderer, which the `dia-markdown` plugin provides. Read it with
 * `useProvided(MarkdownKey)`; it is `undefined` while no plugin provides it, so a reader shows the
 * plain text then.
 */
export const MarkdownKey = ServiceKey.make(
  'markdown',
  (value): value is ComponentType<MarkdownProps> => typeof value === 'function'
)
