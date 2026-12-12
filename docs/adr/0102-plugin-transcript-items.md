---
status: accepted
date: 2026-12-12
decision-makers: William Pei
---

# A plugin adds a stored item to a thread's transcript, and `dia-chat` draws it with the plugin's view

## Context and Problem Statement

A thread's transcript shows only conversation items (`MessageItem`, `ReasoningItem`, `ToolCallItem`) and kernel signals. `dia-thread-scripts` (ADR-0104) must show a setup or teardown batch at the point in the thread where it ran, after a restart and in an archived thread. A `PaneSignal` is "stored and replayed only" (`src/host/services/run-events-seam.ts`): history is rebuilt from `run_items` (`plugins/dia-run-events/store.ts` `readHistory`), so a signal is not shown after a restart. How does a plugin place its own content in a transcript?

## Decision Drivers

* The item keeps its position after a restart, in an archived thread, and through `/clear` and rewind.
* The kernel does not depend on any plugin's content.
* Any plugin can use the mechanism, not only `dia-thread-scripts`.

## Considered Options

* A `PluginItem` agent item, added with a `PluginItemAdded` agent event
* A `PanePluginItem` pane signal
* A slot drawn at a fixed place (the top of the transcript)
* Plugin-held `afterSequence` anchors that `dia-chat` merges into the transcript

## Decision Outcome

Chosen option: "A `PluginItem` agent item, added with a `PluginItemAdded` agent event", because it is stored in `run_items` with the conversation, so it keeps its position wherever the conversation is rebuilt.

| Rule | Value |
| --- | --- |
| Event | `PluginItemAdded { itemId, plugin, kind }` joins `AgentEvent` (`src/shared/domain/agent-event.ts`). A plugin appends it with `RunEvents.append`. `itemId` is the plugin's own id; appending the same `itemId` again leaves the item at its first position |
| Item | `PluginItem { itemId, position, plugin, kind }` joins `AgentItem`. `run_items.kind` gains `'plugin'` through a table rebuild migration in `dia-run-events` |
| Fold | `PaneMessage.role` gains `'plugin'`. A plugin item added during a turn splits the turn's assistant message at that point, live and after a restart |
| View | `dia-chat` declares `TranscriptItemViewsSlot`. The first entry whose `plugin` and `kind` match draws the item, given `{ paneId, itemId }`; the view loads the item's content from its plugin. With no match nothing is drawn |
| Kernel | stores `plugin`, `kind` and `itemId` and does not read them, following the rule of ADR-0066 |

The design is `docs/designs/thread-scripts.md`, section "2. Plugin transcript items".

### Consequences

* Good, because a plugin item follows rewind and `/clear` with the messages around it.
* Good, because the content stays in the plugin's own storage and can change after the item is stored.
* Bad, because every reader of the message list that assumes a message is user, assistant or notice must skip `role: 'plugin'`; the design lists each one.
* Bad, because a plugin's stored content outlives an item that a rewind deleted, until the plugin deletes it.

## Pros and Cons of the Options

### A `PanePluginItem` pane signal

* Good, because no `run_items` migration is needed.
* Bad, because signals are not folded after a restart, so the item disappears.

### A slot drawn at a fixed place

* Good, because the kernel does not change.
* Bad, because an item cannot show at the point in the thread where it happened (a retried setup, a teardown at archive).

### Plugin-held `afterSequence` anchors

* Bad, because the renderer's transcript items carry no event sequence, so `dia-chat` cannot place an anchor.
