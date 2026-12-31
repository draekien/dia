---
status: "accepted, amended by ADR-0117"
date: 2026-12-31
decision-makers: William Pei
---

# The kernel keeps ten capabilities, and Electron main loads no plugins

## Context and Problem Statement

ADR-0019 lists four kernel responsibilities and states that everything else is a plugin. The audit in `docs/designs/plugin-kernel-audit.md` found capabilities in `src/` that are not in that table and cannot move, or should not. Which of them are part of the kernel, and why? (Issue #443.)

## Decision Drivers

* The kernel holds only what a plugin cannot do.
* A capability stays for a stated reason, so a later change can test whether the reason still holds.

## Considered Options

* Extend ADR-0019's kernel table, and keep Electron main free of plugins
* Load plugins in Electron main as well

## Decision Outcome

Chosen option: "Extend ADR-0019's kernel table, and keep Electron main free of plugins", because every row has a reason, and deepseek-harness keeps the same boundary: `apps/desktop` holds its windows, updates and IPC, and loads no plugins.

The kernel is the rows of ADR-0019's table that still apply (Host process supervision, transport, plugin registry and loader) and these:

| Capability | Location | Why it stays |
| --- | --- | --- |
| Slots, list slots and the plugin error boundary | `src/renderer/src/lib/{slots.tsx,list-slots.ts}`, `components/plugin-boundary.tsx` | Plugins draw through them, and they handle a plugin's failure |
| Hooks | `src/shared/plugin/hooks.ts` | Plugins reach each other through them, and they outlive the plugin that intercepts |
| Renderer bootstrap and startup progress | `main.tsx`, `app.tsx`, `components/startup-stream.tsx` | They run before a plugin loads and report the loading |
| Shared UI library and theme provider | `components/ui/`, `index.css` and others | Two or more plugins draw with it, an exported plugin module contains no component (ADR-0059), and the theme applies before plugins load |
| SQLite plumbing | `src/host/services/{database,kernel-migrations}.ts` | It opens the database each plugin is given |
| Path and profile moves | `src/host/services/{path-moves,profile-move}.ts` | A move is recorded before a plugin's data migration runs |
| Background activity scheduler | `src/host/services/background-activities.ts` | ADR-0032: one list of every plugin's activities, with a run-now control. It holds no feature knowledge |
| `pluginOverrides` setting | `src/host/services/settings-store.ts` | It decides which plugins load |
| Generic vocabulary | `src/shared/domain/{uuid,startup,update}.ts` | Used on both sides of the transport |
| Everything in Electron main | `src/main` | Windows, the updater, OS notifications, HTML capture (ADR-0092), the `dia-media:` protocol (ADR-0110), the profile and the logger need Electron's main process |

Electron main loads no plugins:

* A fault in main ends every window and the Host process. ADR-0021 keeps the reloadable code out of it.
* Several of its registrations cannot be undone or repeated while dia runs; a privileged scheme such as `dia-media:` is registered before the app is ready.
* Main offers generic operations, such as `ctx.window.captureHtml`, and the plugin decides what to do with them.

A capability in `src/` that is in neither table is moved by an issue under #494. This ADR amends ADR-0019.

### Consequences

* Good, because a reviewer can check a new file in `src/` against two tables.
* Bad, because a plugin that needs a new Electron API needs a change in `src/main` first.
* Bad, because the shared UI library is most of the renderer kernel (about 13,000 lines), and removing one of its exports refuses older plugins (ADR-0115).

## Pros and Cons of the Options

### Load plugins in Electron main as well

* Good, because a plugin could add an Electron capability.
* Bad, because a faulty plugin could end the app, and a reload could not undo every registration.

## More Information

* Audit: `docs/designs/plugin-kernel-audit.md`.
* deepseek-harness: `apps/desktop/src/main.ts`.
