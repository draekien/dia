import { WindowStatus } from './window-status'

/**
 * Shown in place of the window body when no plugin fills the `root` slot. Keeps a drag row with
 * the window status so the window can still be moved and plugin loading stays visible.
 */
export function NoLayoutPlugin() {
  return (
    <div className="flex h-full flex-col">
      <div className="titlebar-drag flex h-8 shrink-0 items-center justify-end pr-(--titlebar-controls-inset)">
        <WindowStatus />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <p className="max-w-sm text-sm text-muted-foreground">
          No layout plugin is loaded, so Settings and the command palette are unavailable. Restart
          dia to load the layout plugin again.
        </p>
      </div>
    </div>
  )
}
