---
status: "accepted, amended by ADR-0112"
date: 2026-12-06
decision-makers: William Pei
---

# Register every renderer keyboard shortcut with TanStack Hotkeys, and suspend them behind dialogs

## Context and Problem Statement

The renderer's window-wide shortcuts were hand-written `keydown` listeners on `window` or `document` in seven places (`Mod+K`, `Mod+B`, `Mod+Shift+B`, `Mod+Alt+B`, `Mod+J`, `Mod+P`, `Mod+N`), each with its own modifier check. The checks drifted (`Mod+K` accepted Shift and Alt), a listener in the vendored shadcn `SidebarProvider` ran once per provider so `Ctrl B` toggled the main sidebar behind the Settings dialog, and each label chose `⌘` or `Ctrl` by hand (issue #54). How should the renderer register shortcuts so that modifiers match exactly, dialogs suspend them, and labels follow the platform?

## Decision Drivers

* A shortcut must not fire with extra modifiers held, and two shortcuts on one key must not both fire.
* A dialog must stop window shortcuts from acting on the window behind it.
* A label must name the same keys as the binding, per platform.
* Built-in plugins register shortcuts too.

## Considered Options

* TanStack Hotkeys (`@tanstack/hotkeys`, `@tanstack/react-hotkeys`)
* Hand-written listeners with a shared modifier helper

## Decision Outcome

Chosen option: "TanStack Hotkeys", because `useHotkey` matches modifiers exactly, an exclusive `HotkeysProvider` scope suspends every other scope (including `global`) while it is mounted, and `useFormatForDisplay` writes a hotkey as `⌘ K` on macOS and `Ctrl+K` elsewhere.

* Every window shortcut is registered with `useHotkey` in the component that owns its action. The vendored `ui/sidebar.tsx` no longer listens for `Ctrl B`; `dia-layout` registers `Mod+B` once.
* `DialogContent` and `AlertDialogContent` wrap their children in an exclusive `HotkeysProvider` whose scope name is unique to the dialog instance (`dialog-${useId()}`).
* Every label of a registered shortcut is drawn by `useFormatForDisplay` from the same string constant as its registration.
* Only the adapter, `@tanstack/react-hotkeys`, is a direct dependency, pinned exactly at `0.31.0`; it re-exports `@tanstack/hotkeys`, and a second installed copy of the core would have its own manager.
* Plugins import `@tanstack/react-hotkeys` directly. Built-in plugin renderer entries are bundled into the renderer through `import.meta.glob`, so they share the module-scoped `HotkeyManager`.

The design is in the `hotkeys` design spec (deleted, in git history).

### Consequences

* Good, because exact matching removes the per-listener modifier checks, and the dialog scope covers every current and future dialog.
* Good, because a label cannot name different keys from its binding.
* Bad, because the library is beta ("its API may still change", `docs/overview.md` in TanStack/hotkeys); an upgrade is a manual change to the pinned version.
* Bad, because a renderer plugin loaded from a separate bundle would create its own `HotkeyManager` and its hotkeys would not be suspended by dialogs. dia loads no such plugin today.
* Bad, because the formatter writes `Ctrl+J` where the hand-written labels wrote `Ctrl J`.

## Pros and Cons of the Options

### TanStack Hotkeys

* Good, because modifier matching, scopes, held-key state (`useKeyHold`) and display formatting come from one manager.
* Good, because its defaults call `preventDefault` and `stopPropagation`, and skip single keys while a text field has focus while still firing Ctrl and Meta chords.
* Bad, because it adds a dependency in beta.

### Hand-written listeners with a shared modifier helper

* Good, because it adds no dependency.
* Bad, because suspension behind dialogs and platform labels would still be written by hand.

## More Information

* TanStack Hotkeys docs: `docs/guides/sensible-defaults.md` (exact modifier matching, AltGr, inputs), `docs/framework/react/guides/hotkeys-provider-and-scopes.md` (exclusive scopes), `docs/framework/react/guides/formatting-display.md` (formatter), `docs/framework/react/guides/hotkey-manager.md` (singleton manager).
* The composer's Enter and held-modifier handling (#85) stays outside the manager; `useKeyHold` could replace its modifier tracking later.
