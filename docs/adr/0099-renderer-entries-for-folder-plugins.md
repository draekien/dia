---
status: "accepted"
date: 2026-12-08
decision-makers: William Pei
---

# The Host compiles a folder plugin's renderer entry with esbuild, and the renderer runs it with an injected `require`

## Context and Problem Statement

The renderer imports renderer entries with `import.meta.glob('../../../../plugins/*/renderer.ts')` (`src/renderer/src/plugins/built-in-renderer-plugins.ts:21`), so only plugins built into dia can add pages, panels, slot fillers or status bar entries. A plugin loaded from a folder with `plugin_override` runs its `host` entry only (`plugins/dia-meta/building-dia-plugins/SKILL.md`). How does a plugin that dia does not ship, loaded from a folder without a build step, put UI in the window?

## Decision Drivers

* A folder plugin's `host.ts` loads without a build step; its renderer entry must load the same way.
* `plugin_reload` must reload the renderer entry, and a compile error must keep the previous version running, as it does for the host entry.
* A folder plugin has no `node_modules`; its components must run on dia's copies of `react`, `effect`, `@effect/atom-react` and `@tanstack/react-hotkeys`, which hold per-instance state (React hooks, atom registries, the `HotkeyManager`, the `hotkeys` design spec (deleted, in git history)).
* Overriding a shipped plugin with an unmodified copy must keep working.

## Considered Options

* The Host compiles the entry with esbuild to CommonJS during the plugin load; the renderer runs it with `new Function` and an injected `require` over a fixed list of shared modules.
* The plugin author ships prebuilt ESM; the renderer imports it and rewrites shared imports to blob-URL shim modules (paperclip, `.repos/paperclip/ui/src/plugins/slots.tsx:296-404`).
* Main serves the plugin's files over the `dia:` scheme and the renderer imports them as ESM.

## Decision Outcome

Chosen option: "The Host compiles the entry with esbuild to CommonJS", because it needs no build step from the author, reports compile errors through the existing load path, and needs no blob URLs, global objects or per-module shims. deepseek-harness runs plugin bundles the same way, as factories that receive `require` (`.repos/deepseek-harness/packages/client/tsdown.client.ts:2-6`), over a fixed module table (`packages/client/web/src/platform.ts:8-14`).

* Applies to plugins dia does not ship whose manifest declares `renderer`. An override of a shipped plugin runs the renderer entry bundled into dia.
* The renderer entry may import the `RendererSharedModule` literals (`src/shared/plugin/renderer-shared-modules.ts`), relative `.ts`, `.tsx`, `.css` and `.module.css` files, and `@dia-plugin/<shipped plugin>/<file>` exports. Any other specifier fails the load. Adding a literal increments `PLUGIN_API_VERSION` (ADR-0032).
* Folder plugins style UI with the components `@dia/renderer-plugin` exports and with `.module.css` or `.css` files; dia adds the CSS while the plugin is loaded. Tailwind classes that dia's build did not generate are not available.
* The renderer entry runs in the window with no sandbox, with the same trust as the plugin's host entry, which runs in the Host with Node access.
* Design: `docs/designs/folder-plugin-renderer-entries.md`.

### Consequences

* Good, because a plugin written outside the dia repository can add pages, panels, slot fillers and status bar entries, and `plugin_reload` reloads them.
* Good, because a compile error or a disallowed import fails the load with the file and specifier, and the previous version keeps running.
* Bad, because React state in a folder plugin's components is lost on each reload.
* Bad, because the shared-module list is part of the plugin API: a folder plugin cannot use a library outside it, and adding one changes the API version.
* Bad, because `new Function` requires that any future `Content-Security-Policy` on the window allow `'unsafe-eval'`.
* Bad, because changing a shipped plugin's renderer entry still needs creator mode (ADR-0088) and a rebuild.

## Pros and Cons of the Options

### The Host compiles with esbuild; the renderer runs CommonJS with an injected `require`

* Good, because the Host already reads override folders, and esbuild `0.28.2` is already packaged and unpacked from the asar (`electron-builder.yml` › `asarUnpack`).
* Good, because esbuild compiles `.tsx`, CSS and CSS Modules into one module plus one stylesheet in memory (`write: false`).
* Bad, because the bundle travels over IPC as a string on every reload.

### The author ships prebuilt ESM, and shared imports become blob-URL shims

* Good, because dia does not compile anything.
* Bad, because the author needs a build step, which the user rejected on 2026-12-08.
* Bad, because each shared specifier needs a generated shim module and a global object.

### Main serves plugin files over the `dia:` scheme as ESM

* Bad, because main does not know override folders, and `.tsx` and relative imports would need a module server that compiles each file.

## More Information

Amends ADR-0084: its consequence "a Host reload of a loaded plugin does not reload its renderer entry" no longer holds for folder plugins. The comparison of paperclip, deepseek-harness and cordis that led to this decision is in the design's Design rationale.
