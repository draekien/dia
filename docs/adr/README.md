# Architecture Decision Records

This directory holds dia's Architecture Decision Records (ADRs), written in [MADR](https://adr.github.io/madr/) format.

- `template.md` — the MADR template used for new records.
- `NNNN-title.md` — one record per decision, numbered sequentially.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-electron-as-desktop-app-shell.md) | Use Electron as the desktop application shell | accepted |
| [0002](0002-react-typescript-for-renderer.md) | Use React with TypeScript for the renderer | accepted |
| [0003](0003-agent-sdk-runs-in-electron-utility-process.md) | Run the Claude Agent SDK in an Electron utilityProcess | superseded by ADR-0021 |
| [0004](0004-electron-vite-for-build-tooling.md) | Use electron-vite for build tooling | accepted |
| [0005](0005-tailwind-and-shadcn-ui-for-styling.md) | Use Tailwind CSS and shadcn/ui for renderer styling | accepted |
| [0006](0006-pnpm-single-package-repo-layout.md) | Use pnpm with a single-package repo layout | accepted |
| [0007](0007-one-utility-process-per-pane.md) | Run one utilityProcess per pane for concurrent independent agent sessions | superseded by ADR-0021 |
| [0008](0008-local-file-persistence-for-session-and-layout-state.md) | Use local file-based persistence for pane layout and session state | superseded by ADR-0011 |
| [0009](0009-effect-ts-for-main-process-orchestration.md) | Use Effect TS for main-process orchestration logic | superseded by ADR-0010 |
| [0010](0010-extend-effect-ts-to-pane-process-orchestration.md) | Extend Effect TS to pane-process orchestration | accepted, amended by ADR-0015 |
| [0011](0011-delegate-transcript-persistence-to-agent-sdk-session-store.md) | Delegate conversation-transcript persistence to the Agent SDK session store | superseded by ADR-0051 |
| [0012](0012-effect-tsgo-for-effect-aware-typechecking.md) | Use @effect/tsgo for Effect-aware type checking | accepted |
| [0013](0013-shared-schema-module-for-cross-process-code.md) | Extract cross-process schemas into a platform-neutral `src/shared` module | accepted |
| [0014](0014-tanstack-ai-usechat-for-renderer-chat-state.md) | Use TanStack AI `useChat` with a custom IPC ConnectionAdapter for renderer chat state | superseded by ADR-0015 |
| [0015](0015-effect-atom-and-direct-ipc-reducer-for-renderer-chat-state.md) | Use effect-atom and a direct IPC-event reducer for renderer chat state | accepted, amended by ADR-0030 and ADR-0050 |
| [0016](0016-electron-builder-distribution-and-auto-update.md) | Distribute dia as an electron-builder NSIS installer with GitHub-backed auto-update | accepted, amended by ADR-0044 |
| [0017](0017-frameless-window-with-native-overlay-controls.md) | Replace the native window frame with a custom titlebar and native overlay controls | accepted, header strip and colour sync superseded by ADR-0038 |
| [0018](0018-transcript-anchored-file-checkpointing-with-conversation-fork.md) | Transcript-anchored file checkpointing that forks the conversation on rewind | accepted; its rewind-control sentence superseded by ADR-0045 |
| [0019](0019-thin-plugin-kernel-on-effect.md) | Build dia as a thin plugin kernel on Effect, with every feature as a plugin | accepted, amended by ADR-0029, ADR-0059, ADR-0065, ADR-0069, ADR-0075, ADR-0087, ADR-0114 and ADR-0116; kernel row 1 superseded by ADR-0074 |
| [0020](0020-plugin-source-loading-and-hot-reload.md) | Load first-party plugins from source in the dia repo, with per-plugin worktree overrides and hot reload | accepted, amended by ADR-0059 |
| [0021](0021-single-host-process-for-all-panes.md) | Run every pane's agent session and all non-UI plugins in one Host process | accepted, amended by ADR-0092 |
| [0022](0022-renderer-to-host-over-local-websocket.md) | Connect the renderer to the Host over an authenticated localhost WebSocket | accepted, amended by ADR-0051, ADR-0052 and ADR-0074 |
| [0023](0023-agents-as-tabs-within-registered-projects.md) | Organise agents as tabs within registered projects, replacing the split-pane layout | accepted, amended by ADR-0046 and ADR-0053 |
| [0024](0024-background-agents-run-in-tabs-not-on-screen.md) | Run background agents in tabs that are not on screen; closing the window still quits dia | accepted |
| [0025](0025-meta-project-as-a-dia-owned-git-repo.md) | Run a meta project: a dia-owned git repo loaded into every agent, changed through approved proposals | accepted, amended by ADR-0036 and ADR-0100 |
| [0026](0026-plugin-reload-as-a-transaction-with-rollback-and-a-memory-limit.md) | Reload a plugin as a transaction with rollback, per-module generations and a memory limit | accepted, amended by ADR-0069 |
| [0027](0027-eager-and-lazy-plugin-startup.md) | Load plugins as eager or lazy at startup, and report each plugin's progress to the renderer | accepted, amended by ADR-0065, ADR-0084 and ADR-0089 |
| [0028](0028-essential-plugins-and-the-permissions-plugin.md) | Keep essential plugins loaded and un-overridable, and move permission handling into one | superseded by ADR-0029 |
| [0029](0029-plugin-categories-adapter-and-feature.md) | Split plugins into one adapter category and one feature category, and move the Agent SDK into a Claude Code adapter | accepted, category rules superseded by ADR-0065 |
| [0030](0030-user-turns-appear-when-the-host-reports-them-sent.md) | Show a user turn in the transcript when the Host reports it sent, not when the composer submits it | accepted |
| [0031](0031-renderer-plugins-fill-slots.md) | Renderer plugins draw the UI by filling slots: one root slot, and child slots declared by the plugin that fills it | superseded by ADR-0112 |
| [0032](0032-background-activities-and-semver-plugin-api.md) | Plugins schedule background activities through the kernel, keep files in a data directory, and declare a semver plugin API version | accepted, amended by ADR-0078 and ADR-0115 |
| [0033](0033-one-org-of-hired-role-agents.md) | Run one org of hired agents with roles, per-role and overall concurrency caps, and ad-hoc tabs outside the caps | superseded by ADR-0091 |
| [0034](0034-decision-path-and-decision-queue.md) | Review objective plans as a live decision path, and route everything that waits on the user through one decision queue | superseded by ADR-0091 |
| [0035](0035-task-memory-and-retros.md) | Give each task a scratchpad and a transcript record, require a retro before a task completes, and let the retro write scoped long-term memory | superseded by ADR-0091 |
| [0036](0036-tiered-self-improvement.md) | Let agents change the harness through `propose_change`, applied by a risk tier the user sets per change type | superseded by ADR-0091 |
| [0037](0037-run-the-users-claude-code-install.md) | Run the user's own Claude Code install, found by an override or on `PATH`, instead of the binary bundled with the Agent SDK | accepted |
| [0038](0038-transparent-overlay-and-inset-sidebar-frame.md) | Draw the window controls over a transparent overlay and use the shadcn inset sidebar as the window frame | accepted; frame superseded by ADR-0039 |
| [0039](0039-flush-window-frame.md) | Drop the inset card and make the window frame flush with 32px top rows | accepted |
| [0040](0040-chat-plugin-fills-a-main-tab-slot.md) | The chat plugin fills a `main.tab` slot inside the kernel's `main` default | superseded by ADR-0114 |
| [0041](0041-park-refused-turns.md) | Park a turn the account refused instead of failing it, and resume it with `continue` | accepted |
| [0042](0042-sqlite-for-host-runtime-state.md) | Store Host runtime state in SQLite, one database file per owner | accepted, amended by ADR-0043, ADR-0051 and ADR-0079 |
| [0043](0043-workspace-in-host-db.md) | Store the workspace in `host.db` as relational tables, with every session of each agent | accepted, amended by ADR-0074 and ADR-0117 |
| [0044](0044-nightly-build-as-side-by-side-app.md) | Publish a nightly build of `main` as a side-by-side `dia-nightly` app | accepted |
| [0045](0045-hold-to-rewind-under-agent-turns.md) | Hold to rewind from a control under the agent turn | accepted |
| [0046](0046-keep-harness-transcripts-on-removal.md) | Keep the agent harness's transcripts when dia removes a project or an agent | accepted |
| [0047](0047-built-in-secret-rules-for-meta-repo-push.md) | Scan meta repo pushes with a built-in rule set, run in the Host over `git log -p` | accepted |
| [0048](0048-rail-cards-from-many-plugins.md) | Let many plugins add cards to the session rail | superseded by ADR-0061 |
| [0049](0049-base-ui-primitives-under-shadcn-ui.md) | Build the shadcn/ui wrappers on Base UI instead of Radix | accepted; location amended by ADR-0108 |
| [0050](0050-host-keeps-tab-chat-state.md) | The Host keeps each tab's chat state and serves snapshots | superseded by ADR-0074 |
| [0051](0051-session-event-store-in-host-db.md) | Store each agent's conversation as events in `host.db`, and use the Agent SDK transcript only to resume | accepted, amended by ADR-0052 and ADR-0074 |
| [0052](0052-every-pane-event-in-the-agent-event-store.md) | Store every pane event in `agent_events` and send the renderer item updates instead of deltas | accepted, amended by ADR-0074 |
| [0053](0053-router-role-as-the-users-assistant.md) | Take the user's requests in chat through a built-in `router` role that hands work to hired agents and never plans or does the work itself | superseded by ADR-0091 |
| [0054](0054-permission-modes-for-hired-agents.md) | Run hired agents in `auto` where the model and settings allow it, otherwise in `default`, and in `bypassPermissions` only when the user opts a role or hire in | superseded by ADR-0091 |
| [0055](0055-lease-a-feature-plugin-service-for-one-operation.md) | Lease a feature plugin's service for one operation, and close a plugin only after its leases end or 30 seconds pass | accepted, amended by ADR-0060, ADR-0065 and ADR-0074 |
| [0056](0056-run-part-of-a-plugin-while-optional-services-are-provided.md) | Run part of a plugin while optional services are provided, with `ctx.whenProvided` | accepted, amended by ADR-0060 and ADR-0065 |
| [0057](0057-plugin-pages-and-plugin-messages.md) | Let a renderer plugin add pages, and let a plugin's renderer entry call its own host entry over one `CallPlugin` RPC | accepted, amended by ADR-0061, ADR-0068 and ADR-0074 |
| [0059](0059-plugin-module-exports.md) | Let a plugin export source modules that other plugins import | accepted, amended by ADR-0061 and ADR-0065 |
| [0060](0060-typed-plugin-service-keys.md) | Type a plugin service by a key its provider exports | accepted, amended by ADR-0062 |
| [0061](0061-list-slots.md) | List slots: a plugin declares a list it draws, and other plugins add entries to it | accepted, amended by ADR-0109 and ADR-0112 |
| [0062](0062-host-service-keys.md) | Type the services the Host reads by keys defined in `src/` | accepted, amended by ADR-0065, ADR-0073, ADR-0074, ADR-0086 and ADR-0118 |
| [0063](0063-settings-and-palette-plugins.md) | Plugins own the Settings dialog, the command palette and their entries | accepted, amended by ADR-0065 and ADR-0119 |
| [0064](0064-job-titles-and-task-kinds.md) | Name what an agent is hired as a job title, ship seven built-in job titles, and make planning and retro kinds of task | superseded by ADR-0091 |
| [0065](0065-adapter-plugins-are-ordinary-plugins.md) | Adapter plugins load, reload, unload and import under the same rules as feature plugins | accepted, amended by ADR-0074 and ADR-0086 |
| [0066](0066-plugin-owned-fields-in-kernel-contracts.md) | A kernel contract field whose shape a plugin owns is `unknown` in the kernel | accepted, amended by ADR-0118 |
| [0067](0067-hired-agent-sessions-run-headless-in-the-org-plugin.md) | Hired agents' sessions run headless inside the org plugin | superseded by ADR-0074 |
| [0068](0068-plugin-host-entries-serve-streaming-calls.md) | Plugin host entries serve streaming calls, and a subscription holds no lease | accepted |
| [0069](0069-org-work-is-issues-with-deliver-statuses.md) | Make org work issues with deliver statuses, and make dia tools follow the session's permission rules | accepted, amended by ADR-0071, ADR-0072, ADR-0075 and ADR-0091 |
| [0070](0070-plugins-attach-sessions-to-the-host.md) | Plugins attach the sessions they open to the Host, which shows each as a row in its project | superseded by ADR-0074 |
| [0071](0071-executive-assistant-session.md) | Run one Executive assistant session in the org plugin, and route a direct request to one work issue | superseded by ADR-0091 |
| [0072](0072-org-composes-capability-plugins.md) | Split the org plugin into capability plugins that own registries, and make the org compose them | accepted, amended by ADR-0073, ADR-0076 and ADR-0091 |
| [0073](0073-worktree-ledger-and-issue-worktrees.md) | The worktrees plugin keeps a ledger of every worktree, and org issues run in their own worktree when a project opts in | accepted, amended by ADR-0091 |
| [0074](0074-dia-runs-plugin-owns-every-agent-session.md) | A `dia-runs` plugin owns every agent session and a `dia-run-events` plugin owns their event log, and tabs, org and the inbox are views or drivers of runs | accepted, amended by ADR-0086 and ADR-0120 |
| [0075](0075-dia-tools-plugin-serves-dia-tools-over-mcp.md) | A `dia-tools` plugin holds the registry of dia tools and serves it over stdio, HTTP, SSE and the in-process SDK transport | accepted, amended by ADR-0085 and ADR-0092 |
| [0076](0076-build-the-foundation-before-org.md) | Build ten foundation capabilities as plugins before more org work, freeze the org plugin, then rewrite it on them | superseded by ADR-0091 |
| [0077](0077-first-party-plugins-are-named-dia.md) | Name every first-party plugin `dia-<name>`, and move each renamed plugin's data with a plugin data migration | accepted |
| [0078](0078-plugin-data-migrations-and-paths-moved.md) | A plugin declares data migrations that move its data, and the Host records each move so every owner of a path reference rewrites it | accepted, amended by ADR-0117 |
| [0079](0079-terminals-use-lydell-node-pty.md) | Run terminals through `@lydell/node-pty`, a native module with N-API prebuilds and no install script | accepted |
| [0080](0080-org-runs-hires-and-the-assistant-as-runs.md) | Org runs hires and the Executive assistant as runs of `dia-runs`; job titles apply only through start options and the first message | superseded by ADR-0091 |
| [0081](0081-threads-and-agents.md) | Threads are runs the user starts; org issue runs are agents in their own sidebar section, marked by a tab owner; the Assistant is a page entry for its tab and receives org notices when idle | accepted, amended by ADR-0091 and ADR-0117 |
| [0082](0082-job-description-in-the-system-prompt.md) | A job title's job description is appended to its run's system prompt; a run can start without a first message | accepted |
| [0083](0083-new-thread-page-and-drafts.md) | One new-thread page for every target, with drafts kept in renderer `localStorage` and plugin targets in `ThreadTargetsSlot` | accepted, amended by ADR-0119 |
| [0084](0084-manual-plugins-and-renderer-follows-host.md) | Plugins that stay unloaded until the user loads them, and renderer entries that follow the Host | accepted, amended by ADR-0099 |
| [0085](0085-dia-tools-asks-the-user-to-approve-a-tool-call.md) | `dia-tools` lets a tool handler ask the user to approve a call, in dia's window, whatever the session's permission mode | accepted |
| [0086](0086-agent-adapter-registry.md) | Agent adapters register with `dia-agent-adapters`, every model choice names its adapter, and a run keeps the adapter it started on | accepted, amended by ADR-0087 |
| [0087](0087-host-plugins-rename-tabs.md) | A Host plugin renames a tab through `ctx.renameTab`, and agent adapters offer one-shot text generation | accepted, amended by ADR-0117 |
| [0088](0088-creator-mode-threads-on-a-meta-repo-worktree.md) | Creator mode threads change dia on a worktree branch of the meta repo, and the user merges them | accepted |
| [0089](0089-startup-progress-through-main.md) | Report startup progress to the renderer through main before `HostReady`, and show it as an event stream | accepted |
| [0090](0090-status-bar-list-slot.md) | Draw a full-width status bar from `layout.statusBar`, a list slot `dia-layout` owns; dia's own entries come from `dia-status-bar` | accepted |
| [0091](0091-remove-org-and-issues-plugins.md) | Remove the org and issues plugins, and build threads next | accepted |
| [0092](0092-html-capture-in-main-and-content-block-tool-results.md) | Electron main renders agent HTML in a hidden window and returns a screenshot, and a dia tool result is a list of MCP content blocks | accepted |
| [0093](0093-local-image-protocol.md) | Serve image files from absolute local paths to the renderer through a second privileged scheme, `dia-image:` | accepted, amended by ADR-0110 |
| [0094](0094-react-markdown-with-highlight-remark-adapter.md) | Render Markdown with react-markdown, sanitised raw HTML and TanStack Highlight's remark adapter | accepted, amended by ADR-0095 |
| [0095](0095-shiki-stream-highlighting-plugin.md) | Highlight code with Shiki's stream tokenizer in a `dia-highlight` plugin | accepted, amended by ADR-0096 |
| [0096](0096-file-panel-host-read-and-tokenizer-worker.md) | Read files for the File panel through a host stream, and tokenize in a Web Worker | accepted, amended by ADR-0110 |
| [0097](0097-tanstack-hotkeys-for-renderer-shortcuts.md) | Register every renderer keyboard shortcut with TanStack Hotkeys, and suspend them behind dialogs | accepted, amended by ADR-0112 |
| [0098](0098-one-appdata-folder-for-every-build.md) | Keep every build's profile under `%APPDATA%/dia`, with one dev profile per worktree | accepted |
| [0099](0099-renderer-entries-for-folder-plugins.md) | The Host compiles a folder plugin's renderer entry with esbuild, and the renderer runs it with an injected `require` | accepted |
| [0100](0100-update-shipped-meta-skills-by-three-way-merge.md) | Update the shipped skills in an existing meta repo by a three-way merge, and resolve conflicts in a Creator thread | accepted |
| [0101](0101-thread-worktrees-live-until-the-thread-ends.md) | A thread's worktree stays on disk until the thread is archived or deleted | accepted |
| [0102](0102-plugin-transcript-items.md) | A plugin adds a stored item to a thread's transcript, and `dia-chat` draws it with the plugin's view | accepted |
| [0103](0103-run-lifecycle-hooks-and-run-holds.md) | `Runs` calls plugin hooks when a run's directory is created and before its thread ends, and lets a plugin hold a run's turns | accepted, amended by ADR-0105 |
| [0104](0104-thread-scripts-plugin.md) | `dia-thread-scripts` runs a project's setup and teardown scripts, configured in dia settings | accepted |
| [0105](0105-run-opened-lifecycle-hook.md) | `RunLifecycleHook` gains `opened`, called with the run's scope each time a tab opens the run | accepted |
| [0106](0106-checkout-sync-plugin.md) | `dia-checkout-sync` fetches every project's checkout on a schedule and fast-forwards it when no work can be lost | accepted |
| [0107](0107-design-system-tokens-theme.md) | Use draekien/design-system's tokens as dia's renderer theme | accepted |
| [0108](0108-design-system-components-over-shadcn.md) | Use draekien/design-system's components wherever its registry ships one | accepted |
| [0109](0109-session-rail-rows-grouped-by-category.md) | Session rail rows name a category, and the rail draws one card per category | accepted, amended by ADR-0114 and ADR-0121 |
| [0110](0110-local-media-protocol.md) | Serve local images and videos through `dia-media:`, streaming byte ranges | accepted |
| [0111](0111-adapter-panels-declare-tabs.md) | An adapter panel declares its settings as tabs | accepted |
| [0112](0112-plugins-declare-replace-and-wrap-slots.md) | Any plugin declares a slot, and any plugin replaces, wraps or changes what another plugin draws | accepted, amended by ADR-0119 |
| [0113](0113-plugins-intercept-operations-through-hooks.md) | A plugin declares an operation as a hook, and other plugins intercept it | accepted |
| [0114](0114-layout-and-chat-plugins-own-header-rail-and-panels.md) | The layout and chat plugins own the header, the session rail and the panels | accepted |
| [0115](0115-additive-plugin-api-changes-keep-older-plugins.md) | Adding to the plugin API raises the patch version and keeps older plugins loading | accepted |
| [0116](0116-capabilities-that-stay-in-the-kernel.md) | The kernel keeps ten capabilities, and Electron main loads no plugins | accepted, amended by ADR-0117 |
| [0117](0117-dia-workspace-owns-projects-and-threads.md) | A `dia-workspace` plugin owns projects and threads, and the kernel reads no plugin's state at startup | accepted |
| [0118](0118-contracts-live-in-the-plugin-that-provides-them.md) | A contract lives in the plugin that provides it | accepted |
| [0119](0119-plugins-share-renderer-state-as-services.md) | Plugins share renderer state as atoms under a service key | accepted |
| [0120](0120-dia-runs-builds-the-plugin-tools-and-offers-a-system-prompt-hook.md) | `dia-runs` builds the `plugin_*` tools and offers a system prompt hook | accepted |
| [0121](0121-session-rail-card-actions.md) | Plugins add menu actions to session rail cards, and the rail draws their confirmation | accepted |
| [0122](0122-issue-adapter-registry.md) | Issue adapters register with `dia-issue-adapters`, and a message carries an issue as an `IssueAttachment` snapshot | accepted |

## Adding a new ADR

Copy `template.md` to `NNNN-short-title.md` (next sequential number), fill it in, and add a row to the index above.
