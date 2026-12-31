# Pane chat state in effect-atom: registry-held durability, idle-TTL disposal, and an implicit streaming turn

**Date:** 2026-07-18

## Context

Splitting a pane *mid-turn* froze the streaming response (the
[useChat wiring](2026-07-18-usechat-pane-wiring.md) known gap): a split remounts
the surviving `Pane`, and `useChat`'s component-local state died with it. ADR-0015
replaced TanStack AI with effect-atom + a direct IPC-event reducer. Building it
surfaced a few non-obvious points about effect-atom and about modelling the
streaming turn.

## Reasoning / Learning

- **The default registry is already a process-global singleton, so no
  `RegistryProvider` is needed for remount durability.**
  `@effect/atom-react`'s `RegistryContext` is
  `React.createContext(AtomRegistry.make(...))` — the default value is created once at
  module load, outside the React tree. `useAtomValue` reads it without any
  provider. A component remount (the split) re-attaches to the *same* atom, whose
  `SubscriptionRef` and forked IPC subscription never stopped. Mounting a
  `RegistryProvider` is only for scoping/overrides (e.g. a per-window registry or
  `defaultIdleTTL`); we deliberately don't, keeping wiring to zero.

- **Atom lifetime: idle-TTL is the disposal mechanism; there is no per-node
  registry remove.** An `Atom.family` memoises one atom per `paneId` in the
  registry, and the registry exposes no "evict this node" call. Bare, an atom is
  disposed the moment its subscriber count hits zero — which a remount briefly
  causes, tearing down the subscription we're trying to preserve.
  `Atom.setIdleTTL(Duration.seconds(30))` bridges that zero-subscriber window: the
  atom (and its forked fold fiber → Host subscription) survives the remount and is
  disposed only ~30s after the pane is truly gone. Bounded risk: reusing a
  `paneId` within the TTL could surface stale state, but only the last-pane-close
  reset reuses an id, behind a multi-second recreate flow. Revisit with explicit
  close-eviction if it bites.

- **`Atom.subscriptionRef(effect)` gives `Writable<AsyncResult<A,E>, A>`: read is an
  `AsyncResult`, write is a bare `A`.** So `useAtomValue` yields `AsyncResult<PaneChatState>`
  (pending until history loads) — unwrap with `AsyncResult.getOrElse(..., () =>
  emptyPaneChatState)` at the component. Writing sets the
  underlying ref directly, and the forked fold fiber's subsequent
  `SubscriptionRef.update`s build on the written value, so later deltas fold on
  top of it.

- **The "current streaming turn" needs no stored id — it's derivable from the
  public state.** The reducer folds into `{ messages, isLoading }` with *no*
  hidden `streamingId` field (contrast the removed adapter's `TranslationState`
  with its open-message ids). The rule: a delta extends the trailing message iff
  it is an assistant message *and* `isLoading` is true; otherwise it opens a new
  assistant message. `PaneUserMessagesSent` sets `isLoading` true, and only a
  terminal attention (`Completed`/`Errored`) clears it — so the trailing-assistant
  window is exactly one turn. This keeps every field of the state view-meaningful
  (nothing to hide from `MessageView`) and the reducer pure/total, mirroring the
  session reducer `plugins/dia-claude-code/reducer.ts`. `PaneMessageAppended{assistant}` is only
  a backstop: it appends the final text *only* when no deltas built the turn (i.e.
  not currently streaming an assistant message).

- **The pane atom follows one Host stream.** `paneChatAtom`
  (`plugins/dia-chat/pane-chat-atoms.ts`) runs `followHost('dia-run-events', FollowRunChat)`
  in a fiber forked into the atom's scope. A `RunChatSnapshot` replaces the state in the
  `SubscriptionRef`; a `RunEventCommitted` with a higher sequence is folded with the pure
  `reducePaneChat`. Every resubscription starts with a snapshot, so the renderer keeps no
  cursor. `paneRewindAtom` receives its outcomes from the same subscription through a
  per-registry listener set, and mounts the pane atom while a rewind is unresolved. A value
  stream is not used for this, because an atom made from a stream keeps only the last element
  of each chunk.

## Implication

- Renderer state that must outlive a component (survive remounts) belongs in an
  effect-atom family in the global registry, not in component-local state; pair it
  with `setIdleTTL` to bridge the zero-subscriber remount window.
- When modelling a streaming/append log, prefer deriving "what's open" from the
  already-public state over a private cursor field — it keeps the state fully
  view-meaningful and the reducer total.
- New run-event consumers in a renderer should follow `FollowRunChat` with `followHost`
  and fold with a pure reducer into a `SubscriptionRef`, not translate to a foreign protocol.
