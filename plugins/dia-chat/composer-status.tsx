import { PluginBoundary, PluginFailed, useList } from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useMemo } from 'react'
import { type ComposerStatusEntry, ComposerStatusSlot } from './slots'

function ComposerStatus({
  plugin,
  component: Status,
  paneId
}: {
  readonly plugin: string
  readonly component: ComposerStatusEntry['component']
  readonly paneId: PaneId
}) {
  const resetKey = useMemo(() => ({ Status, paneId }), [Status, paneId])
  return (
    <PluginBoundary
      plugin={plugin}
      at={ComposerStatusSlot.name}
      resetKey={resetKey}
      fallback={(error, retry) => (
        <PluginFailed plugin={plugin} error={error} onRetry={retry} size="line" />
      )}
    >
      <Status paneId={paneId} />
    </PluginBoundary>
  )
}

/**
 * Every entry of `ComposerStatusSlot` for the thread `paneId`, in order, with no wrapper element of
 * its own. Render it inside the composer's status row.
 */
export function ComposerStatusEntries({ paneId }: { readonly paneId: PaneId }) {
  return useList(ComposerStatusSlot).map((entry) => (
    <ComposerStatus
      key={`${entry.key.plugin}/${entry.key.id}`}
      plugin={entry.key.plugin}
      component={entry.component}
      paneId={paneId}
    />
  ))
}
