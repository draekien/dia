import type { SetupStepState } from '@shared/domain/tab-setup'
import { AlertTriangle, Check, X } from 'lucide-react'

/**
 * The icon of one step row: a hollow ring while pending, a pulsing dot while running, a check
 * when done, an amber triangle for a warning and an `X` when failed. Decorative: put the state in
 * the row's text for screen readers.
 */
export function StepStatusIcon({ status }: { status: SetupStepState }): React.JSX.Element {
  switch (status) {
    case 'pending':
      return <span className="size-1.5 rounded-full border border-muted-foreground" />
    case 'running':
      return (
        <span className="size-1.5 animate-pulse-slow rounded-full bg-muted-foreground motion-reduce:animate-none" />
      )
    case 'warning':
      return <AlertTriangle className="size-3 text-pulse-amber" strokeWidth={2.5} />
    case 'failed':
      return <X className="size-3 text-foreground" strokeWidth={2.5} />
    case 'done':
      return <Check className="size-3 text-muted-foreground" strokeWidth={2.5} />
  }
}
