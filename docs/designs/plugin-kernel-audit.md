# Audit: what is in `src/`, and what can be a plugin

Issue #443. This is the inventory of every capability in `src/`, the plugin API gaps that block more than one move, and the issue that carries each move. Epic: #494.

Measured on 2026-12-31 at commit `49c586b3`, by reading and `grep`; line counts exclude tests. Callers come from static searches, so check them again before moving a file. This document records the state before the moves; an issue that closes does not change it.

## Summary

| Area | Lines | Stays in core | Can move |
| --- | --- | --- | --- |
| `src/renderer/src` | 19,601 | loader, transport, slots, bootstrap, startup screen, shared UI library | about 4,700 lines of chat, thread, adapter, panel, account and updater UI |
| `src/host`, `src/shared` | 16,022 | boot, transport, plugin platform, SQLite plumbing, path moves, activity scheduler | about 7,700 lines, of which the workspace is about 3,000 |
| `src/main`, `src/preload` | 2,546 | all of `src/main` | the feature methods in `src/preload/host-api.ts`, with the feature that owns each |

Between 2026-11-14 and 2026-12-31, 71 of the 111 commits that changed `plugins/` also changed `src/`, not counting `src/renderer/src/components`. The most changed files were `src/shared/plugin/manifest.ts` (35 commits, 31 of which changed only `PLUGIN_API_VERSION`), `src/renderer/src/plugin-api.ts` (30) and `src/host/plugin-api.ts` (25).

## Plugin API gaps

A gap is listed when it blocks more than one move or plugin.

| Gap | Blocks | Closed by |
| --- | --- | --- |
| `SlotName` is a closed union in `src/renderer/src/lib/slots.tsx`, and a filler gets no props | Header, rail, panels, and every plugin that wants its own slot | #443, pull request 2 (ADR-0112) |
| One plugin fills a slot; another plugin cannot replace, wrap or change it | Every plugin that changes another plugin's UI | #443, pull request 2 (ADR-0112) |
| Five list entry types carry only a label and an icon | Commands, thread row menu, plugin page actions, pages, settings pages | #443, pull request 2 (ADR-0112) |
| Every new export raises `PLUGIN_API_VERSION` and refuses every older plugin | Every move | #443, pull request 2 (ADR-0115) |
| A plugin cannot stop or change another plugin's operation | Policy, redaction and audit plugins | #443, pull request 3 (ADR-0113) |
| The header's toggles are not exported, so a plugin that fills `main.header` loses the rail and panel shortcuts | Header, rail, panels, worktree chip | #443, pull request 4 (ADR-0114) |
| The Host builds every service before any plugin loads, `host.db` tables cannot move into a plugin's `data.db`, and Electron main calls the workspace directly | Workspace, renderer view state, runs, event log | #488 |
| Kernel files name feature plugins (`open-settings.ts`, `actions.ts`, `src/preload/host-api.ts`) | Settings, palette, adapters, runs | #482 |

The blocker #443 gives for the video player, "no way yet confirmed for one plugin to render another plugin's component", does not exist. A plugin provides a component under a `ServiceKey` and another draws it: `useProvided(MarkdownKey)` in `plugins/dia-files/file-panel.tsx`.

These limits stay:

- Plugins do not load in Electron main (ADR-0116).
- A folder plugin that overrides a shipped plugin does not replace its renderer entry (ADR-0099). It replaces the shipped plugin's slots instead.
- An exported module of a plugin contains no component (ADR-0059). A component is shared through a `ServiceKey` or a slot.

## Renderer

Paths are under `src/renderer/src`. "Harness" is the closest package in `deepseek-ai/deepseek-harness`.

| Capability | Files | Lines | Can move | Blocker | Harness | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| Plugin loader and reload | `plugins/` | 441 | no | ADR-0019 | `client/modules`, `client/hmr` | |
| Host transport | `lib/plugin-messages.ts`, `dia.d.ts` | 206 | no | ADR-0019 | `client/connection` | |
| Slots, list slots, plugin error UI | `lib/{slots.tsx,list-slots.ts}`, `components/plugin-{boundary,failed}.tsx` | 434 | no | ADR-0116 | `client/ui-slots` | |
| Bootstrap and `@dia/renderer-plugin` | `main.tsx`, `app.tsx`, `plugin-api.ts` | 355 | no | ADR-0116 | `client/web`, `client/ui-renderer` | |
| Startup progress | `components/startup-stream.tsx`, `hooks/use-startup-log.ts`, `lib/startup-lines.ts` | 306 | no | reports plugin loading | `client/web` | |
| Theme provider | `components/theme-provider.tsx` | 104 | the setting only | applied before plugins load | `client/ui-theme` | #479 |
| Design system, list engine, media viewing, styles | `components/ui/`, `components/*`, `hooks/use-list.ts` and others | about 13,000 | no | shared UI library, used by many plugins | `client/ui-primitives` | |
| Video player | `components/local-video.tsx` | part of the UI library | yes | none | none found | #485 |
| Header, content area | `components/{tab-content,tab-header,window-status,transcript-width-toggle}.tsx` | 288 | yes | closed slots | `client/ui-layout` | #443 |
| Session rail | `components/session-rail.tsx`, `lib/session-rail.ts` | 561 | yes | the header imports its toggle | `client/ui-session-panel` | #443 |
| Right and bottom panels | `components/{right,bottom}-panel.tsx`, `lib/{right,bottom}-panel.ts` | 754 | yes | the header imports their toggles | `client/ui-sidebar-right` | #443 |
| Workspace, view, actions | `lib/{workspace-atoms,view,actions}.ts` | 609 | yes | shared state of every feature plugin | `client/ui-workspace`, `client/ui-session` | #490 |
| Drafts | `lib/drafts.ts` | 144 | yes | coupled to `actions.ts` | `client/ui-conversation` | #490 |
| Pane chat state | `lib/{pane-chat-atoms,pane-rewind}.ts` and others | 695 | yes | the transcript must survive a reload of `dia-chat` | `client/ui-chat` | #492, #206 |
| Adapter, model, permission and thinking helpers | `hooks/use-adapters.ts` and 11 others | 427 | yes | used by four plugins | `client/ui-model-selection` | #480 |
| Plugin management state | `hooks/use-plugins.ts` and 4 others | 208 | yes | the kernel draws the load indicator | `client/ui-plugin-manager` | #481 |
| Account banner, parking | `components/account-banner.tsx`, `lib/account-banner.ts`, `lib/usage-limit-resume-atom.ts` | 220 | yes | none | `client/ui-account-notifications` | #206, #479 |
| Workspace problem and save banners | `components/workspace-{problems,save-banner}.tsx` | 391 | yes | none | none found | #206, #489 |
| Update status, About | `components/about-dialog.tsx` and 2 hooks | 144 | yes | used by two plugins | `apps/desktop` | #483 |
| Settings, palette and projects folder bridges | `components/settings/open-settings.ts`, `components/open-command-palette.ts`, `lib/projects-folder-atom.ts` | 92 | yes | kernel files import them | `client/ui-settings`, `client/ui-commands` | #482, #479 |
| Tab setup steps, worktree chip | `components/{tab-setup-steps,worktree-chip}.tsx` | 147 | yes | the header draws the chip | `experimental/worktree` | #484 |

`hooks/{use-treegrid,use-sort}.ts` (784 lines) are used only by `components/table.tsx`, which no plugin imports. They come from the design system registry (ADR-0108) and stay with it.

## Host and shared

Paths are under `src/host` or `src/shared`.

| Capability | Files | Lines | Can move | Blocker | Harness | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| Host boot | `index.ts`, `host-main.ts`, `typescript-loader.ts` | 339 | no | ADR-0019 | `boot/app-boot` | |
| Transport and contract | `ipc/`, `services/command-deduper.ts`, `shared/ipc/` | 1,749 | feature members only | ADR-0019 | `client/connection`, `api/remotes` | with each feature |
| Plugin platform | `host/plugins/`, `shared/plugin/` | 3,722 | no | ADR-0019 | `boot/plugin-manager`, `boot/hmr` | |
| SQLite plumbing | `services/{database,kernel-migrations}.ts` | 250 | the workspace tables only | ADR-0116 | none found | #488 |
| Path and profile moves | `services/{path-moves,profile-move}.ts` | 162 | no | ADR-0116 | none found | |
| Background activity scheduler | `services/background-activities.ts`, `domain/background-activity.ts` | 301 | no | ADR-0116 | none found | |
| Startup log, update status, UUID | `domain/{startup,update,uuid}.ts` | 185 | no | generic vocabulary | none found | |
| Workspace: projects, tabs, store, import | `services/{pane-workspace,workspace-*,tab-renamer,project-directory}.ts`, `domain/{workspace,project,project-removal,agent-name}.ts` | 2,753 | yes | startup order, `host.db` tables, 16 RPCs, calls from Electron main | `api/workspace-controller` | #489 |
| Workspace problems | `services/workspace-problems.ts`, `domain/workspace-problem.ts` | 251 | yes | needed when loading fails | `api/workspace-controller` | #489 |
| Run summaries | `services/{run-summaries,persistence}.ts`, `domain/run-summary.ts` | 611 | yes | `dia-notifications` reads its event | `client/ui-session-status` | #487 |
| Runs contract and session vocabulary | `services/runs-{seam,client}.ts`, 11 files in `domain/` | 1,128 | yes | read by the workspace | `core/agent-loop`, `api/session-controller` | #491 |
| Run event log, chat projection | `services/{run-event-log,run-events-seam}.ts`, `domain/{agent-event,pane-chat,json-record}.ts` | 1,521 | yes | the event hub replays through it | `core/session` | #492 |
| Event hub | `services/event-hub.ts` | 169 | the pane half | one stream carries both halves | `core/session` | #492 |
| Session protocol | `session/protocol.ts` | 198 | yes | named by the run events contract | `core/agent` | #492 |
| Git contract | `services/git-seam.ts` | 370 | yes | read by `project-entries.ts` | none found | #478 |
| Worktrees contract | `services/worktrees-seam.ts` | 130 | yes | read by the workspace | `experimental/worktree` | #491 |
| Meta repo | `services/meta-repo-seam.ts`, `domain/meta-repo.ts` | 168 | yes | three RPCs | none found | #476 |
| Composer path menu | `services/project-entries.ts` | 115 | yes | one RPC | `context/file-reference-local` | #477 |
| Settings store | `services/settings-store.ts`, `domain/{theme,transcript-width}.ts` | 273 | all but `pluginOverrides` | one shared file | `api/settings-controller` | #479 |
| Window attention, notifications, HTML capture | `services/app-window.ts`, `domain/{notification,html-capture}.ts` | 212 | the payloads only | Electron main handles both | `apps/desktop` | #493 |
| Tool contract | `session/dia-tools.ts` | 219 | the contract, not the plugin operations | ADR-0074 | `core/tools` | #486 |
| Pending user input | `session/pending-user-input.ts` | 111 | yes | none | `interaction/user-questions` | #475 |
| Start permission mode | `session/start-permission-mode.ts` | 25 | yes | none | `interaction/permission-presets` | #475 |
| Adapter status, models, preferences | `domain/{adapter-status,model,model-preferences,legacy-adapter}.ts` | 312 | yes | types on `window.dia` | `core/agent-default-model` | #480 |
| Host plugin API barrel, pane vocabulary, local media paths, reset time text | `plugin-api.ts`, `domain/pane.ts`, `local-media.ts`, `format-reset-time.ts` | 514 | shrinks with each move | shared by every layer | none found | with each feature |

Test support files (234 lines) are not listed.

## Electron main and preload

Every row stays, because plugins do not load in Electron main (ADR-0116). deepseek-harness keeps the same shell outside its plugins, in `apps/desktop`.

| Capability | Files in `src/main` | Lines |
| --- | --- | --- |
| Windows, app lifecycle, window IPC | `index.ts`, `ipc/window-ipc.ts`, `window-state.ts`, `external-url.ts`, `subframe-navigation.ts` | 627 |
| Host process supervision | `host-process.ts` | 270 |
| Profile location and move | `profile.ts` | 301 |
| Updater | `services/updater.ts` | 87 |
| HTML capture | `html-capture.ts`, `html-capture-console.ts` | 257 |
| Local media protocol | `local-media-protocol.ts` | 110 |
| OS notifications | `agent-notifications.ts` | 54 |
| Logger, startup recorder | `logger.ts`, `services/startup-recorder.ts` | 124 |

`src/preload` (716 lines) stays as the bridge. Its feature methods leave with the feature that owns them.
