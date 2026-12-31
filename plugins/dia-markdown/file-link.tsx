import { createContext } from 'react'
import type { FileReference } from './file-references'

/** Opens the file at `path`, at the 1-based `line` when given. */
export type OpenFile = (path: string, line: number | undefined) => void

interface FileOpener {
  readonly baseDirectory: string
  readonly onOpenFile: OpenFile | undefined
}

/** How the surrounding Markdown block resolves and opens files; no `onOpenFile` draws no file links. */
export const FileOpenerContext = createContext<FileOpener>({
  baseDirectory: '',
  onOpenFile: undefined
})

/** The file a {@link FileLink} opens, and the `href` it shows. */
export interface FileTarget {
  readonly reference: FileReference
  readonly href: string
  readonly onOpenFile: OpenFile
}

/** The `file:` URL of `absolutePath`. */
export const fileUrlOf = (absolutePath: string): string => {
  const forward = absolutePath.replaceAll('\\', '/')
  const rooted = forward.startsWith('/') ? forward : `/${forward}`
  return `file://${encodeURI(rooted).replace(/[?#]/g, encodeURIComponent)}`
}

/** A link that opens `target`'s file in the File panel. */
export function FileLink({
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
