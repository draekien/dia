import { Spinner } from '@dia/renderer-plugin'
import { useAtomValue } from '@effect/atom-react'
import { pluginListAtom } from './plugin-list-atom'

/**
 * A line of text in the app header, `Loading plugins 2 of 5`, shown while the Host is still
 * loading plugins and gone once every plugin has settled. The count is the plugins that have left
 * the `Loading` state over all known plugins. Add it to `WindowStatusSlot`; it takes no props and
 * renders nothing until the first plugin list arrives.
 */
export function PluginLoadIndicator() {
  const plugins = useAtomValue(pluginListAtom)
  if (plugins === undefined) return null
  const loading = plugins.filter((plugin) => plugin.status._tag === 'Loading').length
  if (loading === 0) return null

  return (
    <span
      role="status"
      className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
    >
      <Spinner className="size-3.5" />
      Loading plugins {plugins.length - loading} of {plugins.length}
    </span>
  )
}
