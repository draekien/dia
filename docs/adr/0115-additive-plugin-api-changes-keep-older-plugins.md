---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# Adding to the plugin API raises the patch version and keeps older plugins loading

## Context and Problem Statement

`PLUGIN_API_VERSION` is `0.0.70`. Under ADR-0032's caret rule, below 0.1.0 a plugin loads only when its `api` equals the host's version. Every added export therefore changes the constant and every shipped `plugin.json`, and refuses every folder plugin written before it. 31 of the 35 commits to `src/shared/plugin/manifest.ts` between 2026-11-14 and 2026-12-31 changed only this constant. How does the API grow without refusing plugins that do not use the addition? (Issue #443.)

## Decision Drivers

* An added export must not need a change to any existing plugin.
* A plugin that needs an export the host lacks must be refused with a version message, not fail on a missing import.
* A removed or changed export must still refuse the plugins written for it.

## Considered Options

* Move to 0.1.0, and compare patch versions
* Move to 1.0.0
* Keep 0.0.x

## Decision Outcome

Chosen option: "Move to 0.1.0, and compare patch versions".

| Host | Plugin's `api` | Loads |
| --- | --- | --- |
| `0.1.3` | `0.1.0` | yes: the host only added exports since |
| `0.1.0` | `0.1.3` | no: the plugin may use an export the host lacks |
| `0.2.0` | `0.1.3` | no: 0.2.0 removed or changed an export |

* An added export raises the patch version. No `plugin.json` changes.
* A removed or changed export raises the minor version, and every shipped `plugin.json` changes with it.
* From 1.0.0 the rule in ADR-0032 is unchanged: a plugin's minor version is at most the host's.

This is npm's caret range: `^0.1.3` accepts 0.1.3 up to, not including, 0.2.0. ADR-0032 names the caret range but defines it between 0.1.0 and 1.0.0 as "the same minor version", which ignores the patch version, and `isApiCompatible` implements that. This ADR amends ADR-0032.

### Consequences

* Good, because a plugin the user wrote keeps loading when dia adds an export.
* Good, because a plugin written for a newer patch version is refused with a clear message.
* Bad, because the author of a change has to decide whether it is an addition; a wrong answer loads a plugin that then fails.

## Pros and Cons of the Options

### Move to 1.0.0

* Good, because ADR-0032's rule already accepts additions from 1.0.0.
* Bad, because it states that the API is stable, and the moves in #494 remove exports from it.

### Keep 0.0.x

* Good, because no plugin is ever loaded against an API it was not written for.
* Bad, because each addition refuses every older plugin.

## More Information

* Spec: `docs/designs/plugin-extension-points.md`, "Plugin API version". Delivered by pull request 2 of #443.
