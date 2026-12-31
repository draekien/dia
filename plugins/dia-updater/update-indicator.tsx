import { Button, Spinner } from '@dia/renderer-plugin'
import { RotateCwIcon } from 'lucide-react'
import { useUpdateStatus } from './hooks/use-update-status'

/**
 * The header's indicator of dia's self-update: progress while it checks or downloads, and a
 * "Restart to update" button once an update is downloaded. Renders nothing in every other update
 * state. Add it to `WindowStatusSlot`; it takes no props.
 */
export function UpdateIndicator() {
  const status = useUpdateStatus()
  if (status._tag === 'UpdateChecking') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
        Checking for updates…
      </span>
    )
  }
  if (status._tag === 'UpdateDownloading') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
        Updating… {Math.round(status.percent)}%
      </span>
    )
  }
  if (status._tag === 'UpdateReady') {
    return (
      <Button size="sm" variant="outline" onClick={() => window.dia.installUpdate()}>
        <RotateCwIcon />
        Restart to update
      </Button>
    )
  }
  return null
}
