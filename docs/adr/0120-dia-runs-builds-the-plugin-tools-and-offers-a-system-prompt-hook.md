---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# `dia-runs` builds the `plugin_*` tools and offers a system prompt hook

## Context and Problem Statement

ADR-0074 keeps the three `plugin_*` tools in the kernel, so the kernel defines the shape of an agent tool. `dia-runs` also holds the system prompt line about playing videos, because no other plugin can add a line to every run's prompt.

## Decision Drivers

* `dia-tools` owns the shape of a tool.
* A reload that an agent asks for completes although it ends that agent's session.

## Considered Options

* The kernel offers the operations and `dia-runs` builds the tools
* The kernel keeps building the tools

## Decision Outcome

Chosen option: "The kernel offers the operations and `dia-runs` builds the tools".

* `ctx.plugins` has `setOverride`, `clearOverride` and `reload`. `reload` runs in a kernel fiber detached from the caller, so it completes when the caller's plugin closes. `ctx.pluginTools` is removed.
* `dia-runs` registers `plugin_override`, `plugin_reload` and `plugin_clear_override`. A reload of `dia-runs` itself waits for the asking run's turn to end.
* `dia-runs` runs the hook `runs.systemPrompt` (ADR-0113) for each session it opens. The input is the run's id and directory; the output is a list of lines. `dia-video` adds its line by intercepting the hook.

This ADR amends ADR-0074.

### Consequences

* Good, because any plugin can add to a run's system prompt with no change to `dia-runs`.
* Bad, because the tools are missing while `dia-runs` is not loaded; no run can call them then.

## Pros and Cons of the Options

### The kernel keeps building the tools

* Good, because nothing changes for an agent or for the kernel.
* Bad, because the kernel keeps the tool contract for three tools.

## More Information

* Design: `docs/designs/slim-plugin-kernel.md`.
