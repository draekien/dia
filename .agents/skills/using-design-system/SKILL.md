---
name: using-design-system
description: 'Compose surfaces from the draekien/design-system shadcn registry. Use when installing one of its items, building or reviewing a surface that shows records with its components, or deciding what such a surface shows, hides and reveals. Not for other shadcn registries or for shadcn/ui alone.'
metadata:
  purpose: 'Teaches the disclosure and composition decisions this registry''s components assume of the app that assembles them.'
  type: core
  library: design-system
sources:
  - DESIGN.md
  - docs/contexts/design-rules.md
  - registry/registry.json
  - README.md
---

# Compose a surface from the design system

The components encode rules about relationships: which part holds which data, what shows at rest, what a gesture reveals, how far apart neighbours sit. A surface built from them stays consistent only when you make the same decisions the components assume. In this skill, the **caller** is the end user of the built surface. Take item names, part names, props and token names from the docs site at the time of use: before writing any of them, read the page [the docs index](references/docs-index.md) names for that topic.

## Install

Install `tokens` once, before the first component, then each item by name:

```sh
pnpm dlx shadcn@4.21.4 add draekien/design-system/tokens
pnpm dlx shadcn@4.21.4 add draekien/design-system/list
```

Naming `tokens` in the command replaces the project's CSS variables with the system's, every time it runs; arriving as a component's dependency, it only adds the variables the project lacks, so the components render with the project's old colours and font. Install it first to get the full set, and diff the CSS file before running it again, because a second run discards any token the project edited. To change the accent, set `--seed` in the app's own CSS, or pick a preset with `data-theme` after installing `theme-presets`, rather than editing `--primary`; the primary, ring, text on primary and, with `data-mood`, the neutrals derive from it. Read each item's `docs` field, on its component page and in `registry/registry.json`, for the wiring the app must add.

## Rank before laying out

Decide ranks before choosing components. List the goals callers bring to the surface and order them by how many visits bring each; every part takes the rank of the highest goal it serves.

| Rank | Holds | Shows |
| --- | --- | --- |
| 1 Subject | what the record is: media, ID, name, one-line description | always, at the start of the row or the surface's header |
| 2 Fact | one value the surface exists to compare: a state, a person, a figure, a time | always, in its own column or at the row's end |
| 3 Explain | what callers read on some visits: breakdown, history, older entries | in place, one click away |
| 4 Enrich | more about one named entity or value | a hover card on that value's own trigger |
| 5 Elsewhere | everything about one record | the record's own page; peek previews it read-only |

Check that the top goal is answered by reading down the rank 1 column and across to one rank 2 slot, opening nothing; that is what makes the surface fast to scan. Serve a less frequent goal at rank 3, 4 or 5, never with a new rank 2 slot, because each extra slot lengthens the scan for the top goal. Show ranks 1 and 2 for every record before rank 3 for any.

Choose a table when callers compare values down a column, a list when they scan for one record.

## Principles for cases no rule covers

Apply in this order: **Quiet** (draw nothing at rest the caller does not need at rest; reveal it on hover, focus or selection), **Clear** (every figure names its unit, every state shows its word, every control names its action), **Precise** (every part shares an edge or baseline with its neighbour), **Sleek** (4px padding around controls, 12px around content). Clear overrules Quiet: never hide a unit, a state's word or an action's name to draw less, except a row action, which its row reveals on hover or focus. When two principles conflict, the reading that is faster to scan for the top goal wins.

## Composition

- Take every colour, radius, spacing, type, shadow, motion and layer value from a token, never a raw value such as an arbitrary size or a numeric z-index, so a change to the tokens restyles the whole app.
- Set the gap between components on their container, picking the spacing token by how the neighbours relate: the same component repeated, parts of one record, or separate sections. A component carries no margin of its own, so it fits any container.
- Take radius from the radius tokens, never a literal: a control takes the small radius; a container takes the large radius with 4px padding around controls or 12px around content, and media inside content runs to its edges, so corners never nest.
- Put at most two actions in a bar or card, then a menu holding the rest with destructive actions last after a divider; each extra visible action adds a choice the caller must read.
- Give a list or table row at most one action, `ListRowAction` or `TableRowAction`: a 24px ghost icon button shown on row hover or focus, whose tooltip names it; put more than one behind it in a menu.
- Use the accent colour at full chroma only on what can be acted on and on the focus ring, so the accent always means "you can act here"; surfaces may carry its hue at chroma 0.04 or less, and a person's picture, a photo or one from `generated-art`, any hue at chroma 0.11 or less.
- Draw a hovered or selected row with `bg-state-hover`, and a hovered selected row or hovered icon button with `bg-state-active`, never a foreground opacity, so `data-harmony` can tint them.
- Show a state by shape and word, never by colour alone. A dot or initials drawn alone keep the word in the accessible name and in a hover card.
- Give shadows only to layers that float above the page, such as hover cards, menus and peek; a shadow in the page flow reads as a layer that is not there.

## States and results

- Loading: every rank 1 and 2 slot draws a placeholder at its loaded size, so nothing moves when data arrives; a pressed control shows pending at once.
- Permission or failure on a rank 2 value: draw the word Hidden or Unavailable in the slot and state the reason once, outside the list.
- After an action, state the result on the same surface, naming what changed and how many: `Reminder sent for 3 invoices`. When a failure leaves nothing on that surface, such as a save that sets a control back, state it in an error toast.
- An error states what went wrong, then how to fix it. Apologise only when the product itself failed.

## Gotchas

- A supporting line under a control or field is a defect unless it states what the caller cannot see and needs before acting: why something is unavailable and who can change it, a result that cannot be undone, or a format the name cannot hold.
- A sort, grouping or filter the top goal needs is the surface's default, not a setting the caller must choose.
- Progress is a figure with its unit (`Paid 60%`), never a bar alone.
- Every hover, click and drag needs a keyboard route, and every hit area is at least 24×24px.

## Done

The surface is done when each of these holds, checked against the rendered surface:

- The top goal is answered from the rank 1 column and one rank 2 slot, with nothing opened.
- Removing any part drawn at rest loses the caller something.
- No bar, row or card shows more than two actions outside a menu.
- Every element with chroma above 0.04 can be acted on, or is a person's picture.
- Switching from loading to loaded moves no part.
- Every style value in the new code comes from a token.
