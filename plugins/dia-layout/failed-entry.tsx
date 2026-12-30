import { Button } from '@dia/renderer-plugin'
import { TriangleAlertIcon } from 'lucide-react'

/**
 * Drawn in a one-line row, such as the status bar or the header, in place of an entry that threw:
 * a button with the name of the plugin that added the entry. Clicking it calls `onRetry`.
 */
export function FailedEntry({
  plugin,
  onRetry
}: {
  readonly plugin: string
  readonly onRetry: () => void
}) {
  const message = `The ${plugin} plugin failed to show this. Try again`
  return (
    <Button variant="ghost" size="sm" aria-label={message} title={message} onClick={onRetry}>
      <TriangleAlertIcon data-icon="inline-start" aria-hidden className="text-destructive" />
      <span className="font-mono font-normal">{plugin}</span>
    </Button>
  )
}
