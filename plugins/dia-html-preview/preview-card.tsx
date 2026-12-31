import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle
} from '@dia/renderer-plugin'
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { Option, Schema } from 'effect'
import { Maximize2, PanelTop } from 'lucide-react'
import { type RefObject, useMemo, useRef, useState } from 'react'
import { previewDocument } from './document'
import { useDarkTheme } from './hooks/use-dark-theme'
import { useReportedHeight } from './hooks/use-reported-height'
import { HtmlPreviewInput } from './input'

const TOOL_NAME = 'mcp__dia__html_preview'
const INLINE_MAX_HEIGHT = 480
const INITIAL_HEIGHT = 160
const DENIED_FEATURES =
  "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; fullscreen 'none'"

const decodeInput = Schema.decodeUnknownOption(HtmlPreviewInput)

/** The title and HTML of an `html_preview` call's input, or `None` when the input is missing or invalid. */
export const previewOf = (part: ToolCallPart): Option.Option<{ title: string; html: string }> =>
  part.input === undefined ? Option.none() : decodeInput(part.input)

/**
 * Whether `part` is an `html_preview` call to draw as a preview card: it has returned, it did not
 * fail or get denied, and its input decodes. Any other call keeps the default row.
 */
export const isShownPreview = (part: ToolCallPart): boolean =>
  part.name === TOOL_NAME &&
  part.state === 'done' &&
  part.isError !== true &&
  Option.isSome(previewOf(part))

function PreviewFrame({
  frame,
  title,
  html,
  className,
  height
}: {
  readonly frame?: RefObject<HTMLIFrameElement | null>
  readonly title: string
  readonly html: string
  readonly className: string
  readonly height?: number
}): React.JSX.Element {
  const theme = useDarkTheme() ? 'dark' : 'light'
  const srcDoc = useMemo(() => previewDocument(html, theme), [html, theme])
  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow={DENIED_FEATURES}
      className={className}
      style={{ colorScheme: theme, height }}
    />
  )
}

function InlineFrame({
  title,
  html
}: {
  readonly title: string
  readonly html: string
}): React.JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null)
  const reported = useReportedHeight(frame)
  return (
    <PreviewFrame
      frame={frame}
      title={title}
      html={html}
      className="block w-full basis-full rounded-md border-0"
      height={Math.min(reported ?? INITIAL_HEIGHT, INLINE_MAX_HEIGHT)}
    />
  )
}

/**
 * An `html_preview` call as a card: its title, an `Expand` button, and the agent's document in a
 * sandboxed iframe as tall as its content up to 480 px. `Expand` shows the document in a dialog
 * that fills most of the window. Add it to the chat plugin's `ToolCallViewsSlot` with
 * {@link isShownPreview} as `matches`.
 */
export function PreviewCard({ part }: { readonly part: ToolCallPart }): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(false)
  const preview = useMemo(() => previewOf(part), [part])
  if (Option.isNone(preview)) return null
  const { title, html } = preview.value
  return (
    <Item variant="outline" size="sm" className="items-center">
      <ItemMedia variant="icon">
        <PanelTop />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="max-w-full">
          <span className="min-w-0 truncate" title={title}>
            {title}
          </span>
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>
          <Maximize2 data-icon="inline-start" />
          Expand
        </Button>
      </ItemActions>
      <InlineFrame title={title} html={html} />
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[90vh] flex-col gap-3 sm:max-w-[min(96vw,1400px)]">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">{title}</DialogTitle>
          </DialogHeader>
          {expanded && (
            <PreviewFrame
              title={title}
              html={html}
              className="block min-h-0 w-full flex-1 rounded-md border-0"
            />
          )}
        </DialogContent>
      </Dialog>
    </Item>
  )
}
