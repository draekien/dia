import { Button } from '@dia/renderer-plugin'
import { useFormatForDisplay } from '@tanstack/react-hotkeys'
import { COMMAND_PALETTE_HOTKEY, openCommandPalette } from './open-palette'

/**
 * The button naming the palette's hotkey that opens the command palette. Add it to
 * `WindowStatusSlot`; it takes no props.
 */
export function CommandPaletteHint() {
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
