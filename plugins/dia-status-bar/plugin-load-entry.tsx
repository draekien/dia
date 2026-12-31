import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import { PluginListKey, SettingsUiKey, settingsUiOrAbsent } from '@dia-plugin/dia-settings/ui'
import { Effect } from 'effect'
import { CircleAlertIcon } from 'lucide-react'
import { useEffect } from 'react'

const log = (message: string, annotations?: Record<string, unknown>) =>
  Effect.runSync(Effect.logDebug(message, annotations))

/**
 * The status bar entry for plugins that failed to load. While one or more plugins are in the
 * `Failed` state it shows "1 plugin failed to load" or "N plugins failed to load", with the failed
 * plugins' names in its tooltip, and opens Settings › Plugins on click. While no plugin has failed
 * it renders nothing. Add it to `StatusBarItemsSlot`; it takes no props.
 */
export function PluginLoadEntry() {
  const plugins = useServiceAtom(PluginListKey, (list) => list.plugins, undefined)
  const failed = (plugins ?? []).filter((plugin) => plugin.status._tag === 'Failed')
  const failedNames = failed.map((plugin) => plugin.name).join(', ')
  const settings = settingsUiOrAbsent(useProvided(SettingsUiKey))
  useEffect(() => {
    if (failedNames === '') return
    log('Showed the failed plugins in the status bar', { plugins: failedNames })
  }, [failedNames])
  if (failed.length === 0) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="text-foreground"
            onClick={() => settings.open({ plugin: 'dia-settings', id: 'plugins' })}
          />
        }
      >
        <CircleAlertIcon aria-hidden className="text-destructive" />
        {`${failed.length} plugin${failed.length === 1 ? '' : 's'} failed to load`}
      </TooltipTrigger>
      <TooltipContent side="top" className="font-mono">
        {failedNames}
      </TooltipContent>
    </Tooltip>
  )
}
