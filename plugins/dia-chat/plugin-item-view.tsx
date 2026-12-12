import { PluginBoundary, useList } from '@dia/renderer-plugin'
import { TranscriptItemViewsSlot } from '@dia-plugin/dia-chat/slots'

/**
 * Draws the plugin transcript item `itemId` of pane `paneId` with the first
 * `TranscriptItemViewsSlot` view by order whose `plugin` and `kind` match. Draws nothing when no
 * view matches, or when the view throws.
 */
export function PluginItemView({
  paneId,
  itemId,
  plugin,
  kind
}: {
  readonly paneId: string
  readonly itemId: string
  readonly plugin: string
  readonly kind: string
}): React.ReactNode {
  const views = useList(TranscriptItemViewsSlot)
  const view = views.find((entry) => entry.plugin === plugin && entry.kind === kind)
  if (view === undefined) return null
  return (
    <PluginBoundary
      plugin={view.key.plugin}
      at={TranscriptItemViewsSlot.name}
      resetKey={view.component}
    >
      <view.component paneId={paneId} itemId={itemId} />
    </PluginBoundary>
  )
}
