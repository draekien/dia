---
status: "accepted, amended by ADR-0119"
date: 2026-12-31
decision-makers: William Pei
---

# Any plugin declares a slot, and any plugin replaces, wraps or changes what another plugin draws

## Context and Problem Statement

ADR-0031 lets a renderer plugin draw by filling one of a fixed set of slots. The set is a closed union in `src/renderer/src/lib/slots.tsx`, a filler receives no props, and a second plugin that fills a slot fails with `ServiceKeyTakenError`. ADR-0061 added lists, but only the plugin that added an entry can change it, and five entry types carry only a label and an icon. A plugin that adds a badge to a thread row, or replaces the sidebar while `dia-threads` stays loaded, needs a change in `src/`. How does a plugin change UI that another plugin owns, without a kernel change? (Issue #443.)

## Decision Drivers

* The user wants the kernel to be as small as possible and to change rarely to support a plugin, and slots to be more flexible in what they render (2026-12-31).
* A plugin that fails while drawing must not remove the UI it changed.
* The user must be able to find and unload the plugin that changed a piece of UI.

## Considered Options

* Every slot can be filled, replaced and wrapped, and every list entry changed, without the owner opting in
* The owner of a slot chooses its kind, as in deepseek-harness (`single`, `list`, `keyed`, `chain`, `hoc`)
* Keep ADR-0031 and add slot names to the kernel when a plugin needs one

## Decision Outcome

Chosen option: "Every slot can be filled, replaced and wrapped, and every list entry changed, without the owner opting in", because the user chose it (2026-12-31), and the owner cannot know in advance what another plugin will change.

* A plugin declares a slot with `SingleSlot.make<Props>('threads.row')` in a module it exports and draws it with `<Slot of props>`. There is no closed set of names.
* `fillSlot(ctx, slot, component, { priority })` replaces the content. The highest `priority` is drawn; at equal priority, a plugin dia does not ship is drawn before a shipped one, then the first by plugin name. A second filler is not an error.
* `wrapSlot(ctx, slot, wrapper, { order })` draws around the content.
* `changeEntry(ctx, listSlot, entry, change, { order })` replaces, hides or moves a list entry.
* A list entry that was only data can carry `content`, a component drawn in place of its label. The label stays the accessible name.
* A filler, wrapper or changed component that throws is replaced, for that occurrence, by what it changed.
* Settings › Plugins lists what each plugin replaces, wraps and changes.
* `Mod+Alt+Shift+O` shows dia's original UI, without the contributions of any plugin dia does not ship, until the user switches back. It has its own `keydown` listener, because an open dialog suspends every `useHotkey` registration (ADR-0097).

This ADR supersedes ADR-0031. It keeps from ADR-0031 that the kernel draws only the `root` slot, and that the component that owns a region draws the slots inside it. It amends ADR-0061 (an entry can be changed by a plugin that did not add it, and `onRemove` also runs for a hidden entry) and ADR-0097 (one shortcut is not registered with `useHotkey`).

### Consequences

* Good, because a plugin can add a slot, or change another plugin's UI, with no change in `src/`.
* Good, because a plugin never fails to load because another plugin filled the same slot.
* Bad, because an owner cannot prevent a plugin from changing its UI, so a bug in a row can come from a plugin the owner does not know.
* Bad, because adding or releasing a wrapper mounts the wrapped content again, which discards state held in `useState`.

## Pros and Cons of the Options

### The owner of a slot chooses its kind

* Good, because the owner states what others may do.
* Bad, because a change the owner did not foresee needs an edit to the owner.
* Bad, because in deepseek-harness two entries with equal priority throw, so one plugin's load depends on another's.

### Keep ADR-0031 and add slot names when needed

* Good, because it needs no new mechanism.
* Bad, because each new slot is a kernel change and an API version change.

## More Information

* Spec: `docs/designs/plugin-extension-points.md`, Part 1. Delivered by pull request 2 of #443.
* deepseek-harness: `packages/client/ui-slots/src/index.ts`.
