import { Button, PluginBoundary, useList } from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { TriangleAlertIcon } from 'lucide-react'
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
      fallback={(_error, retry) => {
        const message = `The ${plugin} plugin failed to show this. Try again`
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={message}
            title={message}
            onClick={retry}
          >
            <TriangleAlertIcon data-icon="inline-start" aria-hidden className="text-destructive" />
            <span className="font-mono font-normal">{plugin}</span>
          </Button>
        )
      }}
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
