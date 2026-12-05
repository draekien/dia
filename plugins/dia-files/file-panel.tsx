import type { PaneId } from '@dia/plugin'
import {
  actions,
  Button,
  LocalImage,
  resolveLocalPath,
  ToggleGroup,
  ToggleGroupItem,
  useProvided,
  useWorkspace
} from '@dia/renderer-plugin'
import { MarkdownKey } from '@dia-plugin/dia-markdown/markdown'
import { tabOf } from '@shared/domain/workspace'
import { formatMegabytes } from '@shared/plugin/manifest'
import { Duration, Result } from 'effect'
import { FolderOpenIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FileUnavailable } from './calls'
import { FileTextView } from './file-text-view'
import { type FileState, useFile } from './hooks/use-file'
import { useShownFile } from './hooks/use-shown-file'
import type { ShownFile, ShownFiles } from './shown-files'

const LOADING_DELAY = Duration.millis(150)

type View = 'rendered' | 'source'

/** A file size as the File panel's header shows it: `812 B`, `4.2 KB` below 1 MB, else `3.1 MB`. */
export const formatFileSize = (bytes: number): string => {
  if (bytes < 1_000) return `${bytes} B`
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(1)} KB`
  return formatMegabytes(bytes)
}

const directoryOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '')

/** The message the File panel shows for a file it cannot read, naming `path`. */
export const unavailableMessage = (reason: FileUnavailable, path: string): string => {
  switch (reason._tag) {
    case 'FileNotFound':
      return `File no longer at ${path}`
    case 'NotAFile':
      return `${path} is not a file`
    case 'FileTooLarge':
      return `File is ${Math.ceil(reason.size / 1_000_000)} MB; dia shows files up to 50 MB`
    case 'FileIsBinary':
      return 'Binary file, not shown'
    case 'FileUnreadable':
      return `Could not read ${path}: ${reason.message}`
  }
}

function Message({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <p className="p-3 text-muted-foreground text-sm break-words">{children}</p>
}

function Loading(): React.JSX.Element | null {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    // @effect-diagnostics-next-line globalTimers:off -- a React effect delays the loading message; no Effect runtime runs it.
    const timer = setTimeout(() => setShown(true), Duration.toMillis(LOADING_DELAY))
    return () => clearTimeout(timer)
  }, [])
  return shown ? <Message>Loading…</Message> : null
}

function RenderedMarkdown({
  text,
  path
}: {
  readonly text: string
  readonly path: string
}): React.JSX.Element {
  const Markdown = useProvided(MarkdownKey)
  if (Markdown === undefined) return <p className="p-3 text-sm whitespace-pre-wrap">{text}</p>
  return (
    <div className="p-3">
      <Markdown content={text} className="text-sm" baseDirectory={directoryOf(path)} />
    </div>
  )
}

function Body({
  state,
  shown,
  absolute,
  view
}: {
  readonly state: FileState
  readonly shown: ShownFile
  readonly absolute: string
  readonly view: View
}): React.JSX.Element {
  switch (state._tag) {
    case 'Loading':
      return <Loading />
    case 'Image':
      return (
        <div className="p-3">
          <LocalImage path={absolute} size="panel" />
        </div>
      )
    case 'Unavailable':
      return <Message>{unavailableMessage(state.reason, shown.path)}</Message>
    case 'Text':
      return state.text !== undefined && view === 'rendered' ? (
        <RenderedMarkdown text={state.text} path={absolute} />
      ) : (
        <FileTextView
          lines={state.lines}
          complete={state.complete}
          line={shown.line}
          request={shown.request}
        />
      )
  }
}

function ViewToggle({
  view,
  onChange
}: {
  readonly view: View
  readonly onChange: (view: View) => void
}): React.JSX.Element {
  return (
    <ToggleGroup
      value={[view]}
      onValueChange={([value]) => {
        if (value !== undefined) onChange(value as View)
      }}
      variant="outline"
      size="sm"
      aria-label="Show the file"
    >
      <ToggleGroupItem value="rendered">Rendered</ToggleGroupItem>
      <ToggleGroupItem value="source">Source</ToggleGroupItem>
    </ToggleGroup>
  )
}

const sizeOf = (state: FileState): number | undefined =>
  state._tag === 'Image' || state._tag === 'Text' ? state.size : undefined

function ShownFilePanel({
  shown,
  absolute
}: {
  readonly shown: ShownFile
  readonly absolute: string
}): React.JSX.Element {
  const state = useFile(absolute)
  const [chosen, setChosen] = useState<{ readonly request: number; readonly view: View }>()
  const defaultView: View = shown.line === undefined ? 'rendered' : 'source'
  const view = chosen?.request === shown.request ? chosen.view : defaultView
  const size = sizeOf(state)
  const togglable = state._tag === 'Text' && state.text !== undefined
  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-col gap-1.5 border-b px-3 py-2">
        <p className="truncate font-mono text-xs" title={absolute}>
          {shown.path}
        </p>
        <div className="flex min-h-8 items-center gap-2 text-muted-foreground text-xs">
          {size !== undefined && <span className="tabular-nums">{formatFileSize(size)}</span>}
          {togglable && (
            <ViewToggle
              view={view}
              onChange={(next) => setChosen({ request: shown.request, view: next })}
            />
          )}
          <Button
            variant="ghost"
            size="xs"
            className="ms-auto"
            onClick={() => void actions.revealPath(absolute)}
          >
            <FolderOpenIcon data-icon="inline-start" aria-hidden="true" />
            Reveal in File Explorer
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <Body state={state} shown={shown} absolute={absolute} view={view} />
      </div>
    </div>
  )
}

const paneDirectoryOf = (workspace: ReturnType<typeof useWorkspace>, paneId: PaneId): string => {
  const found = workspace === undefined ? undefined : tabOf(workspace, paneId)
  return found !== undefined && Result.isSuccess(found) ? found.success.tab.config.cwd : ''
}

/**
 * The File panel of pane `paneId`: the file `openFile` last showed there, read-only, with its path,
 * size and a Reveal in File Explorer action. Text shows with line numbers, Markdown rendered with a
 * Source toggle, an image as the image; a file that cannot be read shows why.
 */
export function FilePanel({
  paneId,
  shownFiles
}: {
  readonly paneId: PaneId
  readonly shownFiles: ShownFiles
}): React.JSX.Element {
  const shown = useShownFile(shownFiles, paneId)
  const directory = paneDirectoryOf(useWorkspace(), paneId)
  if (shown === undefined) return <Message>No file open.</Message>
  const absolute = resolveLocalPath(directory, shown.path)
  if (absolute === undefined) return <Message>Cannot open {shown.path}</Message>
  return <ShownFilePanel key={absolute} shown={shown} absolute={absolute} />
}
