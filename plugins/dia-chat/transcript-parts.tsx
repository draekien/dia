import {
  cn,
  LocalImage,
  Marker,
  MarkerContent,
  MarkerIcon,
  PluginBoundary,
  StepStatusIcon
} from '@dia/renderer-plugin'
import { ToolCallViewsSlot } from '@dia-plugin/dia-chat/slots'
import type { MessagePart, ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { Brain } from 'lucide-react'
import { formatElapsed } from './elapsed'
import { useToolCallViews } from './hooks/use-tool-call-views'
import { Markdown } from './markdown'
import { summaryFocus } from './steps-section'
import { SubagentCard } from './subagent-card'
import { subagentOf } from './subagents'
import { formatToolOutput, ToolCallLabel } from './tool-call-label'

type ToolCallStatus = 'running' | 'failed' | 'completed'

const toolCallStatus = (part: ToolCallPart): ToolCallStatus => {
  if (part.state === 'running') return 'running'
  return part.isError === true ? 'failed' : 'completed'
}

/**
 * A tool call as a status row: a check, an `X` when it failed, or a spinner while running, then its
 * label and detail. A call with output is a disclosure that shows the output. A finished call that
 * showed image files has a thumbnail of each file under the row.
 */
export function ToolCallRow({ part }: { part: ToolCallPart }): React.JSX.Element {
  const imagePaths = part.state === 'running' ? [] : (part.imagePaths ?? [])
  const disclosure = <ToolCallDisclosure part={part} />
  if (imagePaths.length === 0) return disclosure
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {disclosure}
      <div className="flex flex-wrap gap-1.5 pl-6">
        {imagePaths.map((path) => (
          <LocalImage key={path} path={path} size="thumbnail" />
        ))}
      </div>
    </div>
  )
}

function ToolCallDisclosure({ part }: { part: ToolCallPart }): React.JSX.Element {
  const status = toolCallStatus(part)
  const output = formatToolOutput(part.output)
  const row = (
    <Marker className="pl-0.5 font-mono text-xs">
      <MarkerIcon className="flex items-center justify-center">
        <StepStatusIcon status={status === 'completed' ? 'done' : status} />
      </MarkerIcon>
      <MarkerContent className="flex min-w-0 items-center gap-2">
        <ToolCallLabel part={part} />
        {part.detail !== undefined && (
          <span className="truncate font-sans text-muted-foreground">{part.detail}</span>
        )}
        {status === 'running' && part.elapsedSeconds !== undefined && (
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {formatElapsed(part.elapsedSeconds * 1000)}
          </span>
        )}
      </MarkerContent>
      <span className="sr-only">{status}</span>
    </Marker>
  )
  if (output === undefined) return row
  return (
    <details className="min-w-0">
      <summary className={cn('cursor-pointer list-none hover:bg-muted/60', summaryFocus)}>
        {row}
      </summary>
      <pre className="mt-1 max-h-64 scrollbar-app overflow-auto rounded [scrollbar-gutter:auto] bg-muted px-3 py-2 font-mono text-xs text-foreground/90">
        {output}
      </pre>
    </details>
  )
}

/** A thinking part as a collapsed `Thinking` disclosure that shows `content` as Markdown. */
export function ThinkingDisclosure({ content }: { content: string }): React.JSX.Element {
  return (
    <details className="min-w-0">
      <summary
        className={cn('w-fit cursor-pointer list-none hover:*:text-foreground', summaryFocus)}
      >
        <Marker className="w-fit pl-0.5 text-xs">
          <MarkerIcon className="flex items-center justify-center">
            <Brain className="size-3" />
          </MarkerIcon>
          <MarkerContent>Thinking</MarkerContent>
        </Marker>
      </summary>
      <div className="mt-1 pl-3">
        <Markdown content={content} className="text-muted-foreground" />
      </div>
    </details>
  )
}

/**
 * How a transcript shows subagent calls: `nowMs` (epoch milliseconds) times a running one, `shown`
 * names the one the Subagents panel shows, and `onOpen` shows one there. Leave out `onOpen` where
 * no right panel exists, as in an archived transcript.
 */
export interface SubagentCardsProps {
  readonly nowMs?: number
  readonly shown?: string
  readonly onOpen?: (toolCallId: string) => void
}

/**
 * Renders one part of an agent turn: text as Markdown, thinking as a disclosure, a tool call as a
 * row or with the plugin view that matches it (the row again if that view throws), and a call that
 * started a subagent as a {@link SubagentCard}. Blank text and thinking render nothing.
 */
export function PartView({
  part,
  subagents
}: {
  readonly part: MessagePart
  readonly subagents?: SubagentCardsProps
}): React.ReactNode {
  const views = useToolCallViews()
  const subagent = subagentOf(part, subagents?.nowMs)
  if (subagent !== undefined) {
    return (
      <SubagentCard
        subagent={subagent}
        selected={subagents?.shown === subagent.toolCallId}
        onOpen={subagents?.onOpen}
      />
    )
  }
  if (part.type === 'tool-call') {
    const view = views.viewFor(part)
    if (view === undefined) return <ToolCallRow part={part} />
    return (
      <PluginBoundary
        plugin={view.plugin}
        at={ToolCallViewsSlot.name}
        resetKey={view.component}
        fallback={() => <ToolCallRow part={part} />}
      >
        <view.component part={part} />
      </PluginBoundary>
    )
  }
  if (part.content.trim() === '') return null
  if (part.type === 'thinking') return <ThinkingDisclosure content={part.content} />
  return <Markdown content={part.content} />
}
