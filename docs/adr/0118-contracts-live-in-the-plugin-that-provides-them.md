---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# A contract lives in the plugin that provides it

## Context and Problem Statement

ADR-0062 defines the service keys the Host reads in `src/`: `GitKey`, `RunsKey`, `RunEventsKey`, `WorktreesKey` and `MetaRepoKey`, with their types and the session vocabulary they use. After ADR-0117 no kernel file reads them. Where do the contracts live?

## Decision Drivers

* The kernel names no feature.
* Two files never import each other.

## Considered Options

* Each contract is an exported module of the plugin that provides it
* One `dia-contracts` plugin holds every contract
* Keep the contracts in `src/`

## Decision Outcome

Chosen option: "Each contract is an exported module of the plugin that provides it", because the plugin that changes a contract is then the one that owns it, as ADR-0059 already does for other plugin contracts.

* `docs/designs/slim-plugin-kernel.md` lists each module and the directions in which modules may import each other. Two plugins may import each other's modules; two files may not.
* `dia-agent-adapters/session` holds the session protocol and the vocabulary it uses, because `dia-runs` and `dia-run-events` import `dia-agent-adapters` and not the reverse.
* The kernel defines no service key except the slots it draws.

This ADR amends ADR-0062 (no service key is defined in `src/`) and ADR-0066 (the kernel contracts it describes move to the plugins that own the fields, so the fields have their types).

### Consequences

* Good, because a change to a contract changes no file under `src/`.
* Bad, because a plugin written against an earlier version changes its import paths: `GitKey` comes from `@dia-plugin/dia-git/git`, not `@dia/plugin`.
* Bad, because a folder plugin cannot import another folder plugin, and makes its own key with the same name.

## Pros and Cons of the Options

### One `dia-contracts` plugin holds every contract

* Good, because no plugin imports a feature plugin.
* Bad, because every feature change touches it, as every feature change touches `src/` today.

### Keep the contracts in `src/`

* Good, because no import path changes.
* Bad, because a new field on a run changes the kernel.

## More Information

* Design: `docs/designs/slim-plugin-kernel.md`.
