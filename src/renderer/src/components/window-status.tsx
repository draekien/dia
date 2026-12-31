import { useFormatForDisplay } from '@tanstack/react-hotkeys'
import type { ReactNode } from 'react'
import { Button } from './button'
import { COMMAND_PALETTE_HOTKEY, openCommandPalette } from './open-command-palette'
import { PluginLoadIndicator } from './plugin-load-indicator'

function CommandPaletteHint() {
  const format = useFormatForDisplay()
  return (
    <Button
      size="sm"
      variant="ghost"
      className="gap-1.5 text-muted-foreground"
      onClick={openCommandPalette}
    >
      <span>Commands</span>
      <kbd className="flex items-center gap-0.5 font-mono text-[0.6875rem] leading-none tracking-tight">
        {format(COMMAND_PALETTE_HOTKEY, { parts: true }).map((part) => (
          <span key={part}>{part}</span>
        ))}
      </kbd>
    </Button>
  )
}

/**
 * The window-wide status items: plugin loading progress, then `children`, then a hint that opens
 * the command palette. Render it at the right end of a `titlebar-drag` header row; its buttons
 * are excluded from the drag region.
 */
export function WindowStatus({ children }: { readonly children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <PluginLoadIndicator />
      {children}
      <CommandPaletteHint />
    </div>
  )
}
