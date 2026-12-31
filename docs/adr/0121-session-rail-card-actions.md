---
status: "accepted"
date: 2027-01-01
decision-makers: William Pei
---

# Plugins add menu actions to session rail cards, and the rail draws their confirmation

## Context and Problem Statement

ADR-0109 lets a plugin add rows to a session rail card, but nothing to its title strip. The Pull requests card needs `Unlink merged` and `Unlink all` (issue #464). Rows from several plugins can share one card. How does a plugin add an action to a card, and how do the actions of several plugins combine?

## Decision Drivers

* The user chose one `⋮` menu per card over buttons that show on hover (2027-01-01).
* The user chose a confirmation dialog for `Unlink all` (2027-01-01).
* A menu's items unmount when the menu closes, so an item cannot own a dialog.

## Considered Options

* A `RailActionsSlot` list whose entries name a category, with the dialog drawn by the rail
* An `actions` field on `RailRow`
* Data entries with a label, a state hook and a run function

## Decision Outcome

Chosen option: "A `RailActionsSlot` list whose entries name a category, with the dialog drawn by the rail", because an action belongs to a card, and a card is a category.

* `dia-chat` declares `RailActionsSlot` (`chat.railActions`). A `RailAction` is `{ id, order, category, component }`.
* A card that takes actions draws one `⋮` menu holding them in list order.
* `component` receives `confirm`. The rail draws the dialog and drops it without acting if the action that asked is removed or replaced.

### Consequences

* Good, because a plugin adds an action without adding a row.
* Good, because a plugin draws no dialog, and a reloaded plugin's old callback is never run.
* Bad, because a card's title strip accepts menu items only, not buttons or toggles.

## Pros and Cons of the Options

### An `actions` field on `RailRow`

* Good, because no new list is declared, and hiding a row hides its actions with no extra rule.
* Bad, because a plugin must add a row to add an action.

### Data entries with a label, a state hook and a run function

* Good, because the rail controls how each item looks.
* Bad, because the rail calls a plugin hook, and each new menu item feature needs a new field.

## More Information

* Spec: `docs/designs/session-rail-tray-cards.md`, "Card actions".
* Amends ADR-0109.
