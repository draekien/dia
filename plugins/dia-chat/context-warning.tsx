import { Button } from '@dia/renderer-plugin'
import type { ContextUsage } from '@dia-plugin/dia-agent-adapters/session'
import { contextColor, contextPercent } from './context-meter'
import { useRailRowShown } from './hooks/use-session-rail'
import { type RailRowView, revealRailRow } from './session-rail-state'

/**
 * The composer's `N% context` button for `usage`, coloured by {@link contextColor}, shown only
 * while the session rail's Context `row` is not on screen. A click brings that row into view.
 * Render it while the context needs attention.
 */
export function ContextWarning({
  row,
  usage,
  compactFailed
}: {
  readonly row: RailRowView
  readonly usage: ContextUsage
  readonly compactFailed: boolean
}): React.JSX.Element | null {
  if (useRailRowShown(row)) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="font-medium"
      style={{ color: contextColor(usage, compactFailed) }}
      onClick={() => revealRailRow(row)}
    >
      {contextPercent(usage)}% context
    </Button>
  )
}
