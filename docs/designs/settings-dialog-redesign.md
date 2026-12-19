# Settings dialog redesign (issue #417)

Scope: module. `plugins/dia-settings` (`settings-dialog.tsx`, `slots.ts`, `plugin-settings.tsx`, `renderer.ts`) plus one `group` line per Settings page entry (12 lines in 10 plugins). One PR, branch `feat/settings-dialog-redesign`.

## Name and Purpose

The Settings dialog fits any window from 800 px wide, lists its pages under four labelled groups, and shows each plugin on the Plugins page as one line, with the plugins that need attention first and expanded.

## Success criteria

Confirmed with the user in Understand. Each maps to a test (T) or to the app run in Prove (V).

1. At an 800 × 900 window the dialog's left edge is > 0, its right edge < 800 and its bottom < 900. (V)
2. The nav shows the group labels App, Agents, Projects, Plugins in that order, each page under the group it names; a page that names no group shows under Plugins. (T)
3. With every plugin loaded, a collapsed row shows the plugin name, its status and a Reload button, and no folder path or memory line; expanding the row shows them; Unload and Set folder are items of the row's actions menu. (T + V)
4. With one plugin `Failed`, that plugin is the first row, expanded, and its error text is visible. (T)
5. On every Settings page, the top edge of the first control is below the header's bottom edge. (V)

Before state: `.deliver.local/before/values.md` (dialog 0–800 in an 800 px window; 12 flat nav entries; `Create a plugin…` top 179 = header bottom 179; 5 of 36 plugin rows visible).

## Interface

### `plugins/dia-settings/slots.ts` (exported; consumed by every plugin that adds a page)

```ts
/** The nav groups of the Settings dialog, in the order they show. */
export const SETTINGS_GROUPS = [
  { id: 'app', label: 'App' },
  { id: 'agents', label: 'Agents' },
  { id: 'projects', label: 'Projects' },
  { id: 'plugins', label: 'Plugins' }
] as const

/** The id of a Settings nav group: where a page's nav entry shows. */
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]['id']

export interface SettingsPage {
  readonly id: string
  readonly order: number
  readonly label: string
  /** The nav group the page shows under. A page without one shows under `plugins`. */
  readonly group?: SettingsGroup
  readonly icon: ComponentType<{ readonly className?: string }>
  readonly component: ComponentType<SettingsPageProps>
}
```

`order` keeps its meaning: it orders pages within a group (and the list slot still sorts the whole list by it).

### Page assignments

| Plugin | Page | `group` |
| --- | --- | --- |
| dia-settings | General | `app` |
| dia-terminals | Terminals | `app` |
| dia-agent-adapters | Adapters | `agents` |
| dia-text-generation | Text generation | `agents` |
| dia-mcp | MCP servers | `agents` |
| dia-chat | Threads | `agents` |
| dia-threads | Archived threads | `agents`; `order` 16 → 18, so it follows Threads (17) |
| dia-threads | Projects | `projects` |
| dia-worktrees | Worktrees | `projects` |
| dia-checkout-sync | Checkout sync | `projects` |
| dia-settings | Plugins | `plugins` |
| dia-meta | Meta repo | `plugins` |

### `SettingsDialog` (unchanged export, changed rendering)

- `DialogContent` sizes as `h-[min(48rem,calc(100vh-4rem))] sm:max-w-[min(56rem,calc(100%-4rem))]`: a 2 rem margin on each side from 640 px wide upward (below 640 px, `dialog.tsx:53`'s `max-w-[calc(100%-2rem)]` gives 1 rem). At 800 px the dialog spans 32–768 px.
- The sidebar renders one `SidebarGroup` per entry of `SETTINGS_GROUPS` that has at least one page. Each builds `labelId = settings-group-<id>`, passes `id={labelId}` to its `SidebarGroupLabel` and `aria-labelledby={labelId}` to its `SidebarMenu` (`SidebarGroupLabel` generates no id, `sidebar.tsx:464`). This replaces `aria-label="Settings sections"`. Pages keep their `order` within a group. Empty groups are not drawn.
- A page whose `group` is absent or not an id in `SETTINGS_GROUPS` is placed in `plugins`; an unknown id is logged from an effect that runs when the page list changes, not from render, with `Effect.logWarning('Settings page names an unknown group', { plugin, id, group })`. No page is left out of the nav.
- With no page selected, the dialog selects the first page of the first non-empty group, the first entry the nav shows.

### `PluginSettings` (unchanged export, changed rendering)

- `PluginSettings` returns `<div className="pt-3">` around its content (today a fragment, `plugin-settings.tsx:300`), so the first control sits below the header whether or not a `PluginPageActionsSlot` entry exists (criterion 5).
- Row order: plugins that need attention first, then the rest, each part in the order `usePlugins` returns. A plugin needs attention when its status is `Failed` or `RestartRequired`, it is `Loaded` with a `reloadError`, or the current `rejection` names it. The order is recomputed on every render. A row moves only when it starts or stops needing attention; it can then lose focus, which the change accepts.
- Collapsed row, one line: `ListRowLink` rendered as `<button type="button">` with `aria-expanded={expanded}`, and `aria-controls` the id of the row's detail while expanded. It holds, in order, a chevron (turned 90° while expanded), a `ListRowSubject` whose `ListRowMedia` draws the plugin's `Status` dot only (the word is the dot's accessible name and its tooltip), and the `ListRowName`. A `Failed` dot takes `text-destructive`. The explicit `aria-expanded` replaces the peek state `ListRowLink` sets by default (`mergeProps` puts later arguments last, `list.tsx:637-653`). The list is `<List peekValue={null} onPeekValueChange={toggle}>`: peek stays off, so no row gets the `data-peeked` highlight (`list.tsx:416`), and Space, which requests a peek (`list.tsx:218`), toggles expansion instead. Click, Enter and Space toggle expansion. `toggle` takes `string | null` (`list.tsx:64`), toggles the plugin a string names and ignores `null`; the list calls it only with the row value, on Space.
- One row action group of two registry `ListRowAction`s, shown on row hover or keyboard focus: `ListRowAction label="Reload"` (`label="Load"` when unloaded), then a `DropdownMenu` whose trigger is `render={<ListRowAction label="More actions" />}`, holding Unload (hidden when unloaded), Set folder… and Use bundled (only when overridden). Each action's accessible name is its label followed by the plugin name (`Reload dia-chat`, `More actions dia-chat`). Tab on the focused row moves to Reload, Tab again to More actions, Shift+Tab back. The registry `ListRowAction` allows one action per row; the `list.tsx` local patch listed in `docs/designs/design-system-components.md` adds the second, so this change re-pulls `list` and `button` from the registry and bumps `PLUGIN_API_VERSION` to `0.0.66`.
- A background activity's Run now is a plain `Button` in the activity's own row, not a `ListRowAction`.
- Expanded row adds one `basis-full` block inside the `ListRow` (kept `flex-wrap`), after the `ListRowAction`s, so status, name and actions stay on one line. The block's `pl-14.5` starts its text at the name's left edge. The block holds: the status detail (error), the rejection, the folder line, the memory line, the loading skeleton and the background activities list — the content that today is always shown.
- Expansion state: `PluginSettings` keeps `toggled: ReadonlyMap<string, boolean>`, the user's choice per plugin. A row is expanded when `toggled` holds `true` for it, or holds nothing and the plugin needs attention. A plugin that fails after the page opened therefore expands unless the user collapsed it. Each toggle logs `Effect.logDebug('Plugin row toggled', { plugin, expanded })`.

## Tests changed

- `settings-dialog.test.tsx`: group labels in order, each page under its group, a page with no group and one with an unknown group under Plugins, first page selected by default (criterion 2).
- `plugin-settings.test.tsx`: collapsed row has no path or memory text; Space and Enter on a focused row each toggle expansion once (pressed twice, the row is collapsed again); expanding shows them; Unload and Set folder are items of the More actions menu; a `Failed` plugin is the first row, expanded, with its error (criteria 3, 4). Existing tests that click Unload or Set folder open the menu first.

## Internal Decomposition

- **`slots.ts`** — owns the page contract, including the group ids and their labels and order.
- **`settings-dialog.tsx`** — owns grouping pages into nav groups and the dialog's size.
- **`plugin-settings.tsx`** — owns which plugins need attention, the row order and each row's expansion state.

## Design Rationale

**A closed set of groups declared by `dia-settings`** — the user chose four fixed groups (Understand). A union type lets the compiler reject a misspelt group in an in-repo plugin; `slots.ts` declares the ids, labels and order and the dialog renders them, so no plugin can add a heading with one page under it.

**`group` is optional, defaulting to `plugins`** — plugins outside this repo (meta repo plugins) add pages without the field; they still show, under Plugins, the group that names extensions. Making it required would not stop such an entry at runtime, since list entries are not validated.

**Named `group`, not `section`** — `SettingsSection` and `SettingsLocation.section` already mean a part of a page; reusing the word would give one term two meanings (`docs/glossary.md` rule of one term per concept).

**Attention first, expanded** — the user chose pinning over a banner (Understand). Sorting keeps the failure in the first screen at any list length; expanding it shows the error without another click.

**Reload stays on the row, the rest goes in a menu** — the user chose this (Understand). Reload is the action taken after editing a plugin; Unload and Set folder are rare.

## Rejected Alternatives

**A `settings.groups` list slot** — rejected by the user: a larger contract that lets plugins add single-page headings.

**A summary banner above the list** — rejected by the user in favour of pinning.

**Padding on the dialog's scroll container** — rejected: pages already set their own padding (`general-settings.tsx` `py-3`, `projects-settings.tsx` `py-6`), so container padding would double it on every page except Plugins.

## Refinement Record

Round 1 (sonnet subagent).

**Applied**
- *Correctness* — two controls in one `ListRowAction`; now two `ListRowAction`s, one button each. (After the gate, the user asked for the status as a dot after the chevron and for one row action group of registry `ListRowAction`s; the Interface section states that design.)
- *Correctness* — `SidebarGroupLabel` has no id; the dialog builds `settings-group-<id>`.
- *Correctness* — `PluginSettings` has no root element; it gains a `pt-3` wrapper.
- *Define Errors Out of Existence* — a page with an unknown `group` would vanish; it falls back to `plugins` with a warning.
- *Correctness* — `ListRowLink` sets `aria-expanded` from peek and Space toggles peek; the spec overrides `aria-expanded` and states the Space behaviour.
- *Project rules (logging)* — unknown-group warning and row-toggle debug log added.
- *Avoid Temporal Decomposition* — "starts expanded" replaced by a rule over `toggled` and attention.
- *Principle of least astonishment* — live re-sort stated, with focus kept by key.
- *Correctness* — 2 rem margin holds from 640 px only; stated.
- *Correctness (minor)* — 12 lines in 9 plugins; Archived threads order 18; default page is the first nav entry; tests named.

Round 2 (sonnet subagent).

**Applied**
- *Correctness* — Space set peek and highlighted the row; the list controls `peekValue={null}` and routes Space to expansion.
- *Correctness (minor)* — focus kept on reorder was unverified; the spec now accepts focus loss on a reorder caused by an attention change.
- *Correctness (minor)* — `aria-controls` only while expanded; detail stays a `basis-full` block in the row; 10 plugins; unknown-group warning from an effect; label ownership stated once.

Round 3 (sonnet subagent). No blocker or major; rounds end.

**Applied**
- *Correctness (minor)* — `toggle`'s `string | null` signature stated.
- *Testability (minor)* — a test that Space and Enter each toggle once, since a native keyup click after the List's `preventDefault` could toggle twice.

**Rejected**
- *Names (minor)* — glossary entry and ADR-0063 amendment for "settings group": the term appears only in the `dia-settings` slot contract, which documents it in JSDoc; `ListGroup` is a different component the change does not touch.
