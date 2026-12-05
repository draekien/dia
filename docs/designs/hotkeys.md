# Renderer hotkeys

Issue: draekien/dia#54. Decision: ADR-0097.

Every window-wide keyboard shortcut in the renderer and its plugins is registered with `useHotkey` from `@tanstack/react-hotkeys`, and every shortcut label is drawn by the library's formatter. A dialog suspends every window shortcut while it is open.

## Scope

In scope: the window and document `keydown` listeners below, the labels that name them, and the dialog suspension.

| Shortcut | Action | Registered in (after) | Replaces |
| --- | --- | --- | --- |
| `Mod+K` | open the command palette | `CommandPalette` (`plugins/dia-command-palette/command-palette.tsx`) | `document` listener, Shift and Alt not excluded |
| `Mod+K` | close the command palette | `PaletteCloseHotkey`, rendered inside the palette's `CommandDialog` | the same listener's toggle |
| `Mod+B` | toggle the main sidebar | `Layout` (`plugins/dia-layout/layout.tsx`), beside the `open` state it passes to `SidebarProvider` | the `window` listener in vendored `ui/sidebar.tsx`, which every `SidebarProvider` (layout and Settings) added |
| `Mod+Shift+B` | toggle the session rail | `RailToggle` (`session-rail.tsx`) | `window` listener |
| `Mod+Alt+B` | toggle the right panel | `RightPanelToggle` (`right-panel.tsx`) | `window` listener |
| `Mod+J` | toggle the bottom panel | `BottomPanelToggle` (`bottom-panel.tsx`), `capture: true` | `window` capture listener |
| `Mod+P` | focus the threads search | `ThreadsSidebar` (`plugins/dia-threads/threads-sidebar.tsx`) | `window` listener |
| `Mod+N` | new thread | `ThreadsSidebar` | `window` listener |
| `Escape` | end the session rail peek | `useEndPeekOnOutsideFocus` (`session-rail.tsx`), `enabled` while peeking | `document` listener |

Out of scope: shortcuts while a popover, select or menu is open (they are not dialogs and behave as today), the composer's Enter and held-modifier handling (`send-mode-atom.ts`, `pane.tsx`, #85), element-level `onKeyDown` handlers (lists, tables, menus, completion), the `Ctrl+click` hint in `pull-requests-card.tsx`, `defineAppHotkeys`, and user rebinding.

## Success criteria

1. No `window` or `document` `keydown` listener remains for a shortcut in the table. (Test: each shortcut's test dispatches a `keydown` and observes the action; a grep in the PR body shows no listener.)
2. With a dialog open (Settings, the command palette, an alert dialog), `Mod+B`, `Mod+Shift+B`, `Mod+Alt+B`, `Mod+J`, `Mod+P` and `Mod+N` do nothing to the window behind it. (Test: `dialog.test.tsx`; app: Settings open, `Ctrl B`.)
3. `Ctrl+Shift+K`, `Ctrl+Alt+K` and `Ctrl+Shift+P` do nothing. (Tests in the palette and threads sidebar.)
4. Every shortcut label is drawn by the formatter: `⌘` on macOS, `Ctrl` elsewhere. (Test: a label rendered under `HotkeysProvider platform="mac"` and `platform="windows"`.)
5. `Mod+J` toggles the bottom panel while a terminal has focus. (App.)

## Design

### Command palette hotkey constant

`COMMAND_PALETTE_HOTKEY = 'Mod+K'` lives in `src/renderer/src/components/open-command-palette.ts` beside `OPEN_COMMAND_PALETTE_EVENT`, and `@dia/renderer-plugin` exports it. `dia-command-palette` registers it and `WindowStatus` (kernel UI) labels it, so one string drives both. The new export changes the plugin API: `PLUGIN_API_VERSION` goes from `0.0.52` to `0.0.53` and every `plugins/*/plugin.json` `api` follows (ADR-0032).

### Dependency

`@tanstack/react-hotkeys` `0.31.0`, pinned exactly in `package.json` because the library is beta (ADR-0097). Only the adapter is a direct dependency: it re-exports `@tanstack/hotkeys`, and a second, separately installed copy of the core would have its own manager, across which scopes do not apply (the library's `hotkeys-core` skill, "Install only the adapter"). One renderer bundle holds every built-in plugin's renderer entry (`built-in-renderer-plugins.ts`, `import.meta.glob`), so every plugin that imports `@tanstack/react-hotkeys` shares one `HotkeyManager`. Plugins import it directly, as they import `lucide-react`; `@dia/renderer-plugin` does not re-export the library.

### Hotkey strings

Each shortcut's string is a module constant used for both its registration and its label, so the two cannot differ:

```ts
const TOGGLE_BOTTOM_PANEL = 'Mod+J'
useHotkey(TOGGLE_BOTTOM_PANEL, () => toggleBottomPanel(paneId), { enabled: available, capture: true })
const format = useFormatForDisplay()
<TooltipContent>Bottom panel ({format(TOGGLE_BOTTOM_PANEL)})</TooltipContent>
```

`useHotkey` matches modifiers exactly, so `Mod+K` does not fire on `Ctrl+Shift+K` or `Ctrl+Alt+K` (criterion 3), and `Mod+B`, `Mod+Shift+B` and `Mod+Alt+B` never fire together. `Mod` is Meta on macOS and Control elsewhere, which keeps the bottom panel's current rule that `Ctrl J` on macOS stays with the focused element. AltGr never matches a `Control+Alt` hotkey, as the right panel's `!getModifierState('AltGraph')` check does today.

Every toggle (`Mod+B`, `Mod+Shift+B`, `Mod+Alt+B`, `Mod+J`) sets `requireReset: true`: a held chord repeats `keydown`, and without it holding the keys toggles the panel on and off. The palette's two `Mod+K` registrations ignore every `keydown` with `event.repeat` instead: `requireReset` tracks each registration separately, and the close registration mounts with the dialog, so the first repeat of the press that opened the palette would fire it.

`ignoreInputs` stays `'auto'`: Ctrl and Meta chords and `Escape` still fire while a text field or xterm's textarea has focus, as the current listeners do. `Mod+J` keeps `capture: true` so it reaches the manager before xterm's textarea handles the key (criterion 5).

### Dialogs

`DialogContent` (`ui/dialog.tsx`) and `AlertDialogContent` (`ui/alert-dialog.tsx`) wrap their children in `<HotkeysProvider scope={`dialog-${useId()}`} exclusive>`. While a dialog's popup is mounted, the exclusive scope suspends the `global` scope, which holds every hotkey in the table (criterion 2). A scope is a name, and two providers with one name share one scope, so each dialog instance names its own; with several exclusive scopes active, the most recently activated one owns the keyboard. `dialog.test.tsx` checks that closing an inner dialog leaves the outer one suspending `global`. Dialogs keep their own `Escape` handling (Base UI), which does not go through the manager.

The command palette's `Mod+K` opens it from the `global` scope. Inside the open palette, `global` is suspended, so `PaletteCloseHotkey` registers `COMMAND_PALETTE_HOTKEY` again inside the palette dialog's scope to close it. The same hotkey in two scopes is not a conflict, so neither registration warns. The toggle behaves as it does today.

### Labels

Every label that names a shortcut in the table calls `useFormatForDisplay()` with the shortcut's constant: the right panel, rail and bottom panel tooltips, `WindowStatus`'s `Ctrl K` hint (`parts: true`, one `<span>` per part inside one `<kbd>`), and the threads sidebar's `Kbd` for `Mod+P` and `Mod+N`. The `IS_MAC` and `isMac` constants that only chose a label are removed. The formatter writes `Ctrl+J` where the hand-written label wrote `Ctrl J`; design docs quote the formatter's output.

### Logging

The hotkey callbacks call existing actions (`toggleBottomPanel`, `toggleRail`, `actions.newThread`), which already log where they change state. No new logging.

## Decisions

D1. **Pin exact versions.** The docs call the library beta and say its API may change; a caret range would take a breaking `0.x` minor on install.

D2. **Remove the vendored sidebar listener instead of scoping it.** `SidebarProvider` adds a `window` listener per instance, and Settings mounts a second instance, so `Ctrl B` toggled both. Registering `Mod+B` once, in `Layout`, which owns the sidebar's `open` state, removes the duplicate; the dialog scope then covers the remaining case.

D3. **Suspend in the shared dialog components, not per dialog.** Every dialog in dia uses `DialogContent` or `AlertDialogContent`; putting the scope there covers each current and future dialog with one change.

D4. **Plugins import the library directly; the plugin API adds only `COMMAND_PALETTE_HOTKEY`.** Built-in plugins share the renderer bundle, so a direct import shares the manager. An external renderer plugin loaded from another bundle would get its own manager; dia loads none today.

## Rejected

- **A dia wrapper hook around `useHotkey`** — one more layer that passes its arguments through unchanged.
- **Keeping hand-written listeners with a shared modifier helper** — fixes the modifier drift but not the dialog suspension or the labels.

## Refinement record

Round 1 (inline, effort low):

| # | Finding | Lens | Tag | Outcome |
| --- | --- | --- | --- | --- |
| 1 | "Each shortcut's string is a module constant": `WindowStatus` in `src/` labels `Mod+K`, but `dia-command-palette` registers it, and `src/` does not import plugins, so the label and the binding would be two strings. | Correctness | major | Applied: `COMMAND_PALETTE_HOTKEY` beside `OPEN_COMMAND_PALETTE_EVENT`, exported through `@dia/renderer-plugin`; plugin API `0.0.53`. |
| 2 | "`PaletteCloseHotkey` registers `Mod+K` again": `conflictBehavior` defaults to `'warn'`, which logs on a duplicate registration. | Correctness | major | Applied: `conflictBehavior: 'allow'` on the inner registration. |
| 3 | "A nested dialog's provider ... wins": two providers share the scope name `dialog`, and the docs do not say whether closing one releases the other. | Correctness | major | Applied: a nested-dialog test. |
| 4 | Popovers, selects and menus are not dialogs, so window shortcuts still act behind them. | Correctness | minor | Applied: stated as out of scope (unchanged behaviour). |
| 5 | Project rule "Add logging with Effect's logger methods to code you write". | Project rules | minor | Rejected: the hotkey callbacks are one-line calls to existing functions and contain no Effect code. |

Implementation (the library's `hotkeys-core` and `react-hotkeys` skills, shipped in the installed packages):

| # | Finding | Outcome |
| --- | --- | --- |
| 6 | "Install only the adapter": a separately installed `@tanstack/hotkeys` is a second copy. | Applied: `@tanstack/hotkeys` removed from `package.json`. |
| 7 | "Each open exclusive scope needs its own name": one name for every dialog makes nested dialogs share a scope. | Applied: `dialog-${useId()}`. |
| 8 | "The same hotkey in two scopes is not a duplicate, so there's no conflict warning." | Applied: `conflictBehavior: 'allow'` removed from `PaletteCloseHotkey`. |
| 9 | "Chords repeat while held. Set `requireReset: true` on toggles." | Applied to every toggle. |
| 10 | `SidebarHotkey` would read `useSidebar()` only to call `toggleSidebar`, which flips the `open` state `Layout` already holds. | Applied: `Layout` registers `Mod+B` and calls its own `saveOpen(!open)`. |
