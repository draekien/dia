import { cn } from '@renderer/lib/utils'
import type { RunSummaryStatus } from '@shared/domain/run-summary'
import { cva } from 'class-variance-authority'
import { StatusMedia, type StatusMediaProps } from './status'

const statusDot = cva('', {
  variants: {
    status: {
      StatusNeedsInput: 'text-pulse-amber',
      StatusFailed: 'text-pulse-red',
      StatusParked: 'text-muted-foreground',
      StatusWorking: 'text-muted-foreground animate-pulse-slow motion-reduce:animate-none',
      StatusFinished: 'text-pulse-green',
      StatusIdle: 'text-muted-foreground'
    }
  }
})

const STATUS_FILL: Record<RunSummaryStatus['_tag'], StatusMediaProps['fill']> = {
  StatusNeedsInput: 'full',
  StatusFailed: 'full',
  StatusParked: 'half',
  StatusWorking: 'full',
  StatusFinished: 'full',
  StatusIdle: 'none'
}

const statusRing = cva(
  'absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:hidden',
  {
    variants: {
      status: {
        StatusNeedsInput: 'bg-pulse-amber',
        StatusFailed: 'bg-pulse-red'
      }
    }
  }
)

const STATUS_LABELS: Record<RunSummaryStatus['_tag'], string> = {
  StatusNeedsInput: 'Needs input',
  StatusFailed: 'Failed',
  StatusParked: 'Parked',
  StatusWorking: 'Working',
  StatusFinished: 'Finished',
  StatusIdle: 'Idle'
}

/** The word for an agent status, as the overview, tooltips and screen readers name it. */
export const statusLabel = (status: RunSummaryStatus): string => STATUS_LABELS[status._tag]

interface StatusIndicatorProps {
  readonly status: RunSummaryStatus
  readonly className?: string
  readonly still?: boolean
}

/**
 * The status dot of one agent: amber and pulsing when it needs input, red and pulsing when it
 * failed, a steady half-filled dot while it is parked until a usage limit resets, a slow neutral
 * pulse while it works, steady green when it finished, a dashed ring when idle. Its shape matches
 * every other status dot. Pass `still` for a legend or sample that must not animate, because it
 * stands for a status rather than reporting one. Decorative: put {@link statusLabel} in the
 * accessible name of the row it sits in.
 */
export function StatusIndicator({
  status,
  className,
  still = false
}: StatusIndicatorProps): React.JSX.Element {
  const pulses = !still && (status._tag === 'StatusNeedsInput' || status._tag === 'StatusFailed')
  return (
    <span aria-hidden className={cn('relative flex size-2.5 shrink-0', className)}>
      {pulses && <span className={statusRing({ status: status._tag })} />}
      <StatusMedia
        fill={STATUS_FILL[status._tag]}
        className={cn('relative', statusDot({ status: status._tag }), still && 'animate-none')}
      />
    </span>
  )
}
