import { LocalImage, Marker, MarkerContent, MarkerIcon } from '@dia/renderer-plugin'
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatElapsed } from './elapsed'
import { StallActions, TurnActivityLine, type TurnActivityLineProps } from './turn-activity-line'
import { type StepsSection as StepsSectionBlock, sectionDurationMs } from './turn-steps'

/**
 * The running turn's state, shown on the summary line of the section it is still adding to.
 * `label` names what the turn is doing; leave it out to name the section's latest step. The
 * callbacks back the stall actions.
 */
export interface LiveSteps extends TurnActivityLineProps {
  readonly onResend: () => void
  readonly onInterruptAndRetry: () => void
}

interface StepsSectionProps {
  readonly section: StepsSectionBlock
  readonly live?: LiveSteps
  readonly children: ReactNode
}

/** The focus ring every disclosure summary in the transcript shares. */
export const summaryFocus =
  'rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

const separator = ', '

const STRIP_LIMIT = 8

const sectionImagePaths = (section: StepsSectionBlock): ReadonlyArray<string> => [
  ...new Set(
    section.parts.flatMap((part) =>
      part.type === 'tool-call' && part.state !== 'running' ? (part.imagePaths ?? []) : []
    )
  )
]

function ImageStrip({ paths }: { paths: ReadonlyArray<string> }): React.JSX.Element {
  const shown = paths.slice(0, STRIP_LIMIT)
  const hidden = paths.length - shown.length
  return (
    <div className="flex flex-wrap items-center gap-1.5 pl-6 group-has-[>details[open]]/steps-wrap:hidden">
      {shown.map((path) => (
        <LocalImage key={path} path={path} size="thumbnail" />
      ))}
      {hidden > 0 && <span className="text-muted-foreground text-xs tabular-nums">+{hidden}</span>}
    </div>
  )
}

function StepsSummary({ section }: { section: StepsSectionBlock }): React.JSX.Element {
  const steps = section.parts
  const failed = steps.filter(
    (step): step is ToolCallPart => step.type === 'tool-call' && step.isError === true
  )
  const failedLabel = failed.length === 1 ? failed[0]?.name : failed.length
  const duration = sectionDurationMs(section)
  return (
    <MarkerContent className="tabular-nums">
      {steps.length} {steps.length === 1 ? 'step' : 'steps'}
      {failed.length > 0 && (
        <>
          {separator}
          <span className="text-foreground">{failedLabel} failed</span>
        </>
      )}
      {duration !== undefined && (
        <>
          {separator}
          {formatElapsed(duration)}
        </>
      )}
    </MarkerContent>
  )
}

/**
 * Renders a collapsed run of an agent turn's steps: a summary line, and `children` (the
 * section's rendered parts) when the user expands it. The summary counts the steps, names the
 * failed tool call (or counts them, when more than one failed) and shows the section's duration.
 * Pass `live` while the turn is still adding to this section; the summary then shows the turn's
 * activity (`live.label` and elapsed time) in place of the count, and the stall actions show
 * under it. Collapsed until the user opens it. While collapsed, a strip under the summary shows a
 * thumbnail of each distinct image file the section's finished tool calls showed, at most eight, then the
 * count of the rest.
 */
export function StepsSection({ section, live, children }: StepsSectionProps): React.JSX.Element {
  const imagePaths = sectionImagePaths(section)
  return (
    <div className="group/steps-wrap flex min-w-0 flex-col gap-1">
      <details className="group/steps min-w-0">
        <summary
          className={`w-fit cursor-pointer list-none hover:*:text-foreground ${summaryFocus}`}
        >
          {live === undefined ? (
            <Marker className="pl-0.5 text-xs">
              <MarkerIcon className="flex items-center justify-center">
                <ChevronRight className="size-3 transition-transform group-open/steps:rotate-90 motion-reduce:transition-none" />
              </MarkerIcon>
              <StepsSummary section={section} />
            </Marker>
          ) : (
            <TurnActivityLine activity={live.activity} label={live.label} />
          )}
        </summary>
        <div className="mt-2.5 flex min-w-0 flex-col gap-2.5 pl-6">{children}</div>
      </details>
      {imagePaths.length > 0 && <ImageStrip paths={imagePaths} />}
      {live?.activity.stalled === true && (
        <StallActions
          className="pl-6"
          onResend={live.onResend}
          onInterruptAndRetry={live.onInterruptAndRetry}
        />
      )}
    </div>
  )
}
