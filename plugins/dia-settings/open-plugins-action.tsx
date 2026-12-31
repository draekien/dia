import { actions, Button } from '@dia/renderer-plugin'

/**
 * The button that opens Settings › Plugins from the card shown for a plugin that failed to draw.
 * Fill `PluginFailedActionsSlot` with it; it takes no props.
 */
export function OpenPluginsAction() {
  return (
    <Button variant="ghost" onClick={actions.openPluginsPage}>
      Open Plugins
    </Button>
  )
}
