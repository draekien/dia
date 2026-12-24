---
status: "accepted"
date: 2026-12-24
decision-makers: William Pei
---

# An adapter panel declares its settings as tabs

## Context and Problem Statement

The Adapters settings page showed one component per adapter, under a list of adapter rows. Claude Code plugin management (`docs/designs/claude-plugin-management.md`) adds two more areas to the Claude Code adapter's settings. How does an adapter present several areas of settings on one page?

## Decision Drivers

* Each area is reachable without scrolling past the others.
* An adapter that dia does not ship can choose its own areas.
* A tab cannot belong to an adapter that does not exist.

## Considered Options

* `AdapterPanel` declares a non-empty list of tabs, and the page has an adapter picker above them (chosen).
* An overview page with rows that open sub-pages.
* One Settings nav entry per adapter.
* A separate list slot that any plugin adds tabs to.

## Decision Outcome

Chosen option: "`AdapterPanel` declares its tabs". `AdapterPanel.component` is replaced by `tabs`, which holds at least one `{ id, label, component }`. The page shows a picker of the adapter plugins, the selected adapter's status line, and its tabs. A settings section `<adapter>/<tab>` names a tab; without one the first shows. The page draws each tab inside its own `PluginBoundary` and its centred column.

### Consequences

* Good, because a panel cannot be declared without content, and a tab cannot name an unknown adapter.
* Good, because one tab that throws does not replace the other tabs.
* Bad, because only the selected adapter's status line is visible.
* Bad, because a plugin other than the one that adds the panel cannot add a tab to it.

## Pros and Cons of the Options

### Overview page with rows that open sub-pages

* Good, because the overview can show a count for each area.
* Bad, because moving between two areas goes through the overview.

### One Settings nav entry per adapter

* Good, because no adapter picker is needed.
* Bad, because the Settings dialog's nav groups change with the loaded adapters.

### A separate list slot for tabs

* Good, because other plugins can add tabs.
* Bad, because a tab can name an adapter that is not loaded, and no second contributor exists.

## More Information

* `PLUGIN_API_VERSION` goes from 0.0.68 to 0.0.69: `@dia/renderer-plugin` exports the stock shadcn `Tabs` components, which `draekien/design-system` does not ship (ADR-0108).
