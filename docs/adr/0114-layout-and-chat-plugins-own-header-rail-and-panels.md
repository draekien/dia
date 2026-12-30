---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# The layout and chat plugins own the header, the session rail and the panels

## Context and Problem Statement

ADR-0040 keeps the content of the `main` and `main.header` slots in the kernel, and ADR-0109 draws the session rail in the kernel. About 1,600 lines of `src/renderer` exist for these parts. The rail and panel components read slots that `dia-chat` declares, by name. A plugin cannot add a header button, and a plugin that fills `main.header` loses the rail and panel shortcuts, because the buttons that register them are not exported. Which plugin owns each part? (Issue #443.)

## Decision Drivers

* ADR-0019: every feature is a plugin.
* The user chose this as the first move (2026-12-31), with the screen looking the same.
* ADR-0040's driver still holds: with the chat unloaded, the user can register a project and start a thread.

## Considered Options

* `dia-layout` owns the header and content area; `dia-chat` owns the rail, the panels and their header buttons
* One new plugin for the header, rail and panels
* Export the header's buttons from the kernel

## Decision Outcome

Chosen option: "`dia-layout` owns the header and content area; `dia-chat` owns the rail, the panels and their header buttons", because each part goes to the plugin that already declares the lists it draws.

* `dia-layout` declares the slots `layout.sidebar`, `layout.main`, `layout.header` and `layout.thread`, and the list `layout.headerActions`. It draws the breadcrumb and the content area as the slots' own content, so neither has a kernel default.
* `dia-chat` adds four header actions: transcript width, session rail, bottom panel and right panel. Each registers its own shortcut.
* `dia-chat` provides `RightPanelKey`, with which another plugin opens a panel.
* `RailFact`, which ADR-0109 names, becomes `FactLine` in `@dia/renderer-plugin`, because it draws a labelled fact and does not depend on the rail.
* `dia-layout` shows a notice in the content area while no plugin fills `layout.thread`.

This ADR supersedes ADR-0040. It amends ADR-0109 (the rail is drawn by `dia-chat`; rows, categories and cards are unchanged) and ADR-0019 (these parts are no longer an exception to "every feature is a plugin").

### Consequences

* Good, because any plugin adds a header button with `addEntry`.
* Good, because `@dia/renderer-plugin` loses 20 exports that only existed for these parts.
* Good, because the transcript width button disappears while the chat is unloaded, which ADR-0040 recorded as a defect.
* Bad, because the header, rail and panels disappear while `dia-layout` or `dia-chat` reloads.

## Pros and Cons of the Options

### One new plugin for the header, rail and panels

* Good, because one plugin can be replaced to change all of them.
* Bad, because `dia-chat` declares the rail rows and panels, so the new plugin and `dia-chat` would each depend on the other.

### Export the header's buttons from the kernel

* Good, because it is a small change.
* Bad, because the code stays in the kernel, and each new button is a kernel change.

## More Information

* Spec: `docs/designs/plugin-extension-points.md`, Part 3. Delivered by pull request 4 of #443.
