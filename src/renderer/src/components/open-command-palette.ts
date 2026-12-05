/**
 * The hotkey that opens and closes the command palette. Register it with `useHotkey` and label
 * it with `useFormatForDisplay` from `@tanstack/react-hotkeys`, so the label names the bound keys.
 */
export const COMMAND_PALETTE_HOTKEY = 'Mod+K'

/** The window event the command palette listens for to open. */
export const OPEN_COMMAND_PALETTE_EVENT = 'dia:open-command-palette'

/**
 * Opens the command palette from anywhere in the renderer, as Cmd/Ctrl+K does. The palette
 * responds while the `command-palette` plugin is loaded.
 */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))
}
