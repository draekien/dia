---
status: "accepted, amended by ADR-0114 and ADR-0121"
date: 2026-12-19
decision-makers: William Pei
---

# Session rail rows name a category, and the rail draws one card per category

## Context and Problem Statement

ADR-0061 made the session rail's cards a list slot: `chat` declares `RailCardsSlot` (`chat.railCards`), and each plugin adds a `RailCard` with its own title and body. Each card drew its body in its own layout, so the rail mixed meters, lists and paragraphs, and two plugins that showed facts about the same subject (dia-chat's context and dia-cost's tokens, both about the session) drew two cards. How do plugins add to one card together, so that the rail shows a few cards that each group related one-line facts? (Issue #411.)

## Decision Drivers

* Any plugin can add a fact to a card another plugin also adds to, without that plugin's code or a shared registry of cards.
* Every fact on the rail is one line, so cards stay short at 288px.
* The user can hide a whole card or one plugin's part of it.
* An agent writing a plugin in a Creator run can find out which cards exist before adding to one.

## Considered Options

* A `RailRowsSlot` whose rows each name a category; rows with the same category share a card
* A `RailCategoriesSlot` that declares each card (`{ id, order, title }`), and a `RailRowsSlot` whose rows name a card's `id`
* Keep `RailCardsSlot`, and restyle each card body

## Decision Outcome

Chosen option: "A `RailRowsSlot` whose rows each name a category", because a plugin adds to a card in one step, and no plugin has to declare a card before another can use it.

* `chat` declares `RailRowsSlot` (`chat.railRows`) in `plugins/dia-chat/slots.ts`. A `RailRow` is `{ id, order, category, name, component }`. It replaces `RailCardsSlot` and `RailCard`, which replace ADR-0061's bullet "The `chat` plugin owns the session rail's cards …" and the `RailCard` named in its Consequences.
* Rows whose `category` matches after trimming and lower-casing share one card. The card is titled as the lowest-order row spells the category. Cards are ordered by their lowest row `order`, rows by `order`, then plugin name, then `id`. A row whose category is blank is not drawn, and the window logs a warning for it.
* A row's component draws zero or more `RailFact` lines, each one line with a label. A card whose rows draw no fact is hidden.
* Settings hides a card or a row. The hidden parts are saved under `dia.rail.hiddenParts`; the old `dia.rail.hidden` value is ignored.
* dia-chat gains a host entry. The window reports the current cards and rows to it, and dia-creator's Creator-scoped `rail_categories` tool returns the last report.
* `PLUGIN_API_VERSION` goes to 0.0.64, because `RailCardChecklist`, `revealRailCard` and `useRailCardShown` are removed from `@dia/renderer-plugin`.

### Consequences

* Good, because related facts from different plugins share one card: the Session card holds dia-chat's Context, dia-cost's Tokens and dia-chat's background tasks.
* Good, because the card layout belongs to the kernel `SessionRail`, so every card draws its facts the same way.
* Bad, because two plugins that spell the same category differently by more than case (`Plan limits` and `Plan-limits`) draw two cards; `rail_categories` exists so a Creator run can read the spellings in use.
* Bad, because a row cannot draw more than one-line facts; a plugin that needs a larger view adds a right panel (`PanelsSlot`) instead.

## Pros and Cons of the Options

### A `RailCategoriesSlot` that declares each card

* Good, because each card has one place that sets its title and order.
* Bad, because a plugin must declare a card, or depend on the plugin that declares it, before adding a row to it.
* Bad, because two plugins that declare the same `id` still need a rule for which title wins.

### Keep `RailCardsSlot`, and restyle each card body

* Good, because no plugin contract changes.
* Bad, because facts about one subject from two plugins stay in two cards.

## More Information

* Spec: `docs/designs/session-rail-tray-cards.md`.
* Amends ADR-0061.
