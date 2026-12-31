import { Button, useProvided } from '@dia/renderer-plugin'
import { SettingsUiKey, settingsUiOrAbsent } from '@dia-plugin/dia-settings/ui'

/**
 * The button that opens Settings › Plugins from the card shown for a plugin that failed to draw.
 * Fill `PluginFailedActionsSlot` with it; it takes no props.
 */
export function OpenPluginsAction() {
  const settings = settingsUiOrAbsent(useProvided(SettingsUiKey))
  return (
    <Button
      variant="ghost"
      onClick={() => settings.open({ plugin: 'dia-settings', id: 'plugins' })}
    >
      Open Plugins
    </Button>
  )
}
