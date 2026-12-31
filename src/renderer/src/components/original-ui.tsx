import { detectPlatform } from '@tanstack/react-hotkeys'
import { Effect } from 'effect'
import { useEffect } from 'react'
import { showOriginalUi, useOriginalUi } from '../lib/slot-contributions'
import { Button } from './button'

const isMac = detectPlatform() === 'mac'

const isShortcut = (event: KeyboardEvent): boolean =>
  event.code === 'KeyO' && event.altKey && event.shiftKey && (isMac ? event.metaKey : event.ctrlKey)

const show = (shown: boolean): void => {
  Effect.runFork(Effect.logInfo(shown ? 'Showing the original UI' : 'Showing plugins again'))
  showOriginalUi(shown)
}

/**
 * Shows dia's original UI when the user presses Mod+Alt+Shift+O, whether or not a dialog is open. It
 * does nothing while the focus is inside an iframe. Call it once, in the app's root component.
 */
export function useOriginalUiShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcut(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      show(true)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])
}

/**
 * The row across the top of the window that says the original UI is shown and returns to the
 * plugins' UI. Draws nothing otherwise. Place it above the `root` slot.
 */
export function OriginalUiStrip() {
  if (!useOriginalUi()) return null
  return (
    <div className="titlebar-drag flex h-8 shrink-0 items-center gap-2 border-b bg-background px-4 pr-(--titlebar-controls-inset) text-xs text-foreground">
      <span role="status">Showing dia's original UI</span>
      <Button variant="outline" size="sm" onClick={() => show(false)}>
        Show plugins again
      </Button>
    </div>
  )
}
