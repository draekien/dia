---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# Plugins share renderer state as atoms under a service key

## Context and Problem Statement

The renderer kernel exports the state that several plugins read: `useWorkspace`, `useView`, `actions`, `useRunSummaries`, `useAdapters`, `openSettings`. An exported plugin module holds no hook, component or `window.dia` call (ADR-0059). How does a plugin share renderer state?

## Decision Drivers

* One instance of the state exists, also when the user loads the owning plugin from a folder.
* A reader handles an absent owner.

## Considered Options

* A service whose value holds atoms and actions
* Atoms defined in an exported module
* Hooks in the service value

## Decision Outcome

Chosen option: "A service whose value holds atoms and actions".

* The key and its types are in the owner's exported `ui` module, for example `@dia-plugin/dia-workspace/ui`. The renderer entry provides the value.
* `useServiceAtom(key, atomOf, absent)` in `@dia/renderer-plugin` reads one atom of it, and `absent` while no plugin provides the key.
* Settings opens through `SettingsUiKey`. The command palette provides no service, because only its own plugin opens it.
* A component that several plugins draw is a member of a service (`VideoKey`) or an entry of a slot.
* The header status items are entries of `layout.windowStatus`, and the rows of Settings › General are entries of `settings.general`.
* `PluginFailed` draws the kernel slot `plugin-failed.actions`, which `dia-settings` fills with the Open Plugins button. The card names no plugin.
* `usePluginHealth(name)` in `@dia/renderer-plugin` reports whether both entries of a plugin loaded, because only the kernel sees both registries.
* A setting that only the renderer reads (theme, send mode, transcript width) is in `localStorage`. The theme stays with the kernel's theme provider, which reads it before the first paint.

This ADR amends ADR-0063 (`openSettings` and `openCommandPalette` leave the kernel), ADR-0083 (`dia-workspace` owns the drafts; their `localStorage` keys do not change) and ADR-0112 (the kernel draws a second slot).

### Consequences

* Good, because the renderer kernel holds no feature state.
* Bad, because a reader writes `useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)` where it wrote `useWorkspace()`.

## Pros and Cons of the Options

### Atoms defined in an exported module

* Good, because a reader imports the atom directly.
* Bad, because the bundled copy and a folder copy of the owner each define the atom, and readers of the bundled copy see no updates.

### Hooks in the service value

* Good, because the reader's call is short.
* Bad, because the hook would run only while the service is provided, which breaks the rules of hooks.

## More Information

* Design: `docs/designs/slim-plugin-kernel.md`.
