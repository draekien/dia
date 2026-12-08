# Renderer entries for folder plugins

Scope: module. dia loads the `renderer` entry of a plugin that dia does not ship and that loads from a folder set with `plugin_override`, so a plugin written outside the dia repository can add pages, panels, slot fillers and status bar entries. Recorded as ADR-0099, which amends ADR-0084.

Last verified against: commit `2efba794`, 2026-12-08. Implementation runs the `effect-ts`, `module-design` and `testing-principles` skills (root `CLAUDE.md`).

## Success criteria

1. A folder plugin `weather` with `"renderer": "renderer.tsx"` whose setup calls `addEntry(ctx, PagesSlot, …)` shows its page in the sidebar after `plugin_override`, without restarting dia, in the dev build and in the packaged build.
2. After an edit to `renderer.tsx` or to a file it imports, `plugin_reload weather` closes the open `weather` page (ADR-0061: `layout` closes an open page whose entry is removed, including on a reload), the sidebar lists one `weather` page, and opening it shows the new page content.
3. A syntax error in `renderer.tsx`, or an import of a specifier Part 1 does not allow (`lodash`, `@shared/domain`, `@dia/plugin`, `./missing`), makes `plugin_reload` return the failure with the file and specifier in the message, and the previous version of both entries keeps running. On a first load the plugin is `Failed`.
4. A folder plugin's component that calls `useState`, `useAtomValue` and `useHotkey` works: it runs on dia's copies of `react`, `@effect/atom-react` and `@tanstack/react-hotkeys`.
5. A `.css` or `.module.css` file the renderer entry imports applies while the plugin is loaded and is removed when it unloads. Two folder plugins that each define `.card` in `card.module.css` do not change each other's elements.
6. Settings › Plugins › Unload of a folder plugin removes its pages (ADR-0084 behaviour, unchanged).
7. `plugin_override` of a shipped plugin (`dia-terminals`) with an unmodified copy of its folder loads, and runs the renderer entry bundled into dia, as it does at `2efba794`.

## Part 1: what a folder plugin's renderer entry may import

`src/shared/plugin/renderer-shared-modules.ts` (platform-neutral, ADR-0013):

```ts
/** A bare specifier a folder plugin's renderer entry may import; dia supplies the module. */
export const RendererSharedModule = Schema.Literals([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'effect',
  'effect/reactivity',
  '@effect/atom-react',
  '@tanstack/react-hotkeys',
  'lucide-react',
  '@dia/renderer-plugin'
])
export type RendererSharedModule = typeof RendererSharedModule.Type
```

A renderer entry may import:

- a `RendererSharedModule` literal;
- a relative path to a `.ts`, `.tsx`, `.css` or `.module.css` file inside the plugin folder;
- `@dia-plugin/<shipped plugin>/<file>`, when `resolvePluginExport` accepts it against the manifests dia ships.

Every other specifier fails the build, including `@dia/plugin`: host values reach a renderer entry only through `callHost` and `followHost` (ADR-0057).

The literals are the third-party specifiers the shipped renderer entries import (search of `plugins/**/*.ts{,x}` at `2efba794`), minus the ones only one shipped plugin needs (`@xterm/*`, `@dnd-kit/*`, `react-markdown`, `@tanstack/react-query`, `@tanstack/react-form`). Adding a literal changes the plugin API: `PLUGIN_API_VERSION` increments (ADR-0032).

## Part 2: the Host builds the bundle

`src/shared/plugin/renderer-bundle.ts`:

```ts
/**
 * A folder plugin's renderer entry as one module that `evaluateBundle` runs, with the manifest the
 * Host loaded it from. `code` is opaque to every other reader. `revision` increases each time a
 * load of the plugin succeeds. `css` holds the CSS the entry's files import, absent when they
 * import none.
 */
export const RendererBundle = Schema.Struct({
  revision: Schema.Int,
  manifest: PluginManifest,
  code: Schema.String,
  imports: Schema.Array(Schema.String),
  css: Schema.optional(Schema.String)
})
export type RendererBundle = typeof RendererBundle.Type
```

`src/host/plugins/renderer-bundles.ts`:

```ts
/**
 * The renderer entries of plugins dia does not ship. `within(root, manifest, use)` runs one load
 * of plugin `manifest.name` from `root`. When dia does not ship the plugin and `manifest` names a
 * `renderer` entry, it compiles that entry first and fails with a PluginLoadError naming the file
 * and specifier when a file does not compile or imports a specifier Part 1 does not allow. When
 * `use` succeeds it keeps the compiled bundle under the next revision, or removes the kept bundle
 * when nothing was compiled; when `use` fails the kept bundle is unchanged. `read(name)` returns
 * the kept bundle, or none.
 */
export class RendererBundles extends Context.Service<RendererBundles, {
  readonly within: <A, E, R>(
    root: string,
    manifest: PluginManifest,
    use: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E | PluginLoadError, R>
  readonly read: (name: string) => Effect.Effect<Option.Option<RendererBundle>>
}>()('RendererBundles') {}
```

- `makeRendererBundlesLive(pluginsRoot)` reads every `<pluginsRoot>/<name>/plugin.json` once when the layer is built. A name with a manifest there is shipped; its `exports` decide which `@dia-plugin/...` specifiers a folder plugin may import. Shipped plugins do not change while dia runs. A name dia does not ship can only load from an override, so `within` needs no origin.
- `imports` lists every specifier the build marked `external`, sorted. The renderer loads exactly those modules before it runs `code`.
- `HostPlugins` (`src/host/plugins/host-plugins.ts`) passes the registry `{ ...loader, load: (name, root, use) => loader.load(name, root, (loaded) => bundles.within(root, loaded.manifest, use(loaded))) }`. `peek` stays `loader.peek`, which `makePluginControl` also receives (`host-plugins.ts:134`). The build runs inside `modules.transact` and before the registry's name and API checks in its swap (`plugin-registry.ts:912-922`): a manifest that fails those checks still fails the load, after a build whose result is discarded.
- A failed build fails the load, so `plugin_reload` keeps the previous version and returns the message (success criterion 3).
- When dia ships the plugin and the override's manifest names `renderer`, `within` logs `Renderer entry ignored for a shipped plugin` with `{ plugin }` at warning.
- `within` runs esbuild's `build` with `bundle: true`, `write: false`, `format: 'cjs'`, `platform: 'browser'`, `jsx: 'automatic'`, `sourcemap: 'inline'`, `outdir` set (esbuild names output files from it; nothing is written) and `absWorkingDir: root`, so error locations are relative to the plugin folder. One `onResolve` plugin marks each `RendererSharedModule` literal and each accepted `@dia-plugin/...` specifier `external`, and returns an error naming the specifier for any other bare specifier. It skips `kind === 'entry-point'`: on Windows the entry path `C:\...` matches a bare-specifier filter.
- The result's `outputFiles` holds `<entry>.js`, and `<entry>.css` when a bundled file imports a `.css` file. esbuild compiles `x.module.css` as CSS Modules with no extra option: the class `.card` in `card.module.css` becomes `.card_card`, and the import's default export maps `card` to `card_card` (spike, esbuild `0.28.2`). That name does not include the plugin, so `within` makes local class names unique per plugin (for example a `<plugin>_` prefix). The esbuild option or plugin that does this is unverified. `code` is the `.js` file's `text` followed by `//# sourceURL=dia-plugin://<name>/<entry>`, so DevTools lists it under the plugin's name; `css` is the `.css` file's `text`.
- After `within` succeeds with a kept or removed bundle, the `HostPlugins` loader publishes `PluginStatusChanged { name }` through `EventHub`. The registry keeps a reloaded plugin's status `Loaded` (`src/shared/plugin/plugin-registry.ts:407-411`) and `publishChanges` skips an unchanged `PluginInfo` (`plugin-registry.ts:390`), so a reload that changes neither the status nor `memoryBytes` publishes no other event. `use` includes the registry's swap, which sets `Loaded` before it returns, so the Host lists the plugin `Loaded` when the event arrives. A plugin left `Waiting` is not `Loaded`; the event the registry publishes when it opens triggers the renderer load.
- `within` logs `Renderer bundle kept` with `{ plugin, revision }` at info, and the build failure at warning.
- `package.json` gains `esbuild` `0.28.2` (the version `tsx` `4.23.15` resolves) as a pinned dependency. `electron.vite.config.ts` already marks `esbuild` external in the main build and `electron-builder.yml` already unpacks it from the asar.

## Part 3: the IPC contract

- `PluginInfo` does not change. Both registries build it, and only the Host has bundles.
- `DiaRpcs` (`src/shared/ipc/rpc.ts`) gains `ReadRendererBundle { payload: { name: PluginName }, success: Schema.NullOr(RendererBundle) }`: `contextBridge` does not keep an `Option`'s prototype, so the preload returns `RendererBundle | null`. Its handler in `src/host/ipc/rpc-handlers.ts` calls `RendererBundles.read`. The Host layer that builds `HostPlugins` provides `RendererBundles`, and the `makeHostPluginsLive` JSDoc lists it under "Requires".
- `PluginApi` (`src/shared/ipc/contract.ts`) and `window.dia.plugins` (`src/preload/host-api.ts`) gain `readRendererBundle(name)`.
- `PROTOCOL_VERSION` goes from `0.0.40` to `0.0.41`.

## Part 4: the renderer runs the bundle

`src/renderer/src/plugins/shared-modules.ts`:

```ts
/** Loads the module a folder plugin's renderer entry gets for `specifier`, or none for a specifier dia does not share. */
export const loadSharedModule: (
  specifier: string
) => Effect.Effect<Option.Option<unknown>, PluginLoadError>
```

It looks `specifier` up in a `Record<RendererSharedModule, () => Promise<unknown>>` of `import()` calls, whose type fails `pnpm typecheck` when a literal has no loader, and then in `virtual:dia-plugin-exports`. `diaPluginExports` (`vite/plugin-exports.ts`) gains `resolveId` and `load` for `virtual:dia-plugin-exports`, which exports `{ '@dia-plugin/<plugin>/<file>': () => import('@dia-plugin/<plugin>/<file>') }` for every export of every shipped manifest. Today `diaPluginExports` only resolves `@dia-plugin/...` to a file path (`vite/plugin-exports.ts:27-31`).

`src/renderer/src/plugins/folder-entries.ts`:

```ts
/**
 * Runs `bundle` and returns its module exports. `require` inside the bundle returns the module
 * `loadSharedModule` loads for each specifier the bundle imports. Fails when the bundle imports a
 * specifier dia does not share, or throws while it runs.
 */
export const evaluateBundle: (bundle: RendererBundle) => Effect.Effect<unknown, PluginLoadError>
```

`evaluateBundle` loads every shared module the bundle requires, then runs `code` with `new Function('require', 'module', 'exports', code)`. It logs the specifiers it loads at debug. No `Content-Security-Policy` is set in `src/renderer/index.html` or `src/main` at `2efba794`; a future CSP must allow `'unsafe-eval'` for this.

When the bundle has `css`, the renderer registry adds a `<style data-dia-plugin="<name>">` element holding it when the plugin's scope opens, and removes the element when the scope closes.

## Part 5: the renderer registry follows folder plugins

`makeRendererPlugins` (`src/renderer/src/plugins/renderer-plugins.ts`) takes the Host's plugin API next to the bundled sources, and holds a `Ref` that maps each folder plugin name to the `RendererBundle` the follower last read for it. A name is in the `Ref` only while the Host lists it `Loaded` with `origin: 'override'`, it is not a bundled name, and `readRendererBundle` returned a bundle for it.

- `catalog.names()` returns the bundled names and the `Ref`'s names. `catalog.resolve(name)` returns `{ root: name, origin: 'override' }` for a name in the `Ref`.
- `read` for a name in the `Ref` takes `bundle.manifest` as the manifest and `evaluateBundle(bundle)` as the entry. `peek` and `load` therefore always have a bundle, and a folder plugin's renderer entry never starts as `Failed` for want of one.
- `read` for a bundled name is unchanged: the bundled manifest and entry, whatever the Host's origin.

`followHostPlugins` changes as follows:

- It seeds its queue from the names in `renderer.list()` and in `host.list()`, so a folder plugin the Host already has `Loaded` when the window starts (an override kept in settings) is followed without a status event.
- `reconcile` no longer drops names the renderer registry does not list (the `statusIn(rendererPlugins, name) !== undefined` filter, `renderer-plugins.ts:95`). It handles each queued name present in the Host list or the renderer list.
- `reconcile` calls `host.list()` first. For a name the Host lists `Loaded` with `origin: 'override'` that is not bundled, it calls `readRendererBundle(name)`. When the returned `revision` differs from the `Ref`'s, it writes the bundle into the `Ref` and calls `renderer.load(name)`, which opens the renderer entry or replaces the running one (`plugin-registry.ts:932-939`). React state inside the plugin's components is lost on a reload.
- For a name in the `Ref` that the Host lists as not `Loaded`, or no longer with `origin: 'override'`, it calls `renderer.unload(name)` and removes the name from the `Ref`. `plugin_clear_override` only edits settings (`src/host/plugins/plugin-sources.ts:129-132`); the origin changes at the plugin's next load.
- `startRendererPlugins` (`built-in-renderer-plugins.ts`) is unchanged; it already passes `window.dia.plugins` to `followHostPlugins`.
- A failure while the renderer entry runs (`evaluateBundle` or setup) leaves the Host `Loaded` and the renderer entry `Failed`. It shows in Settings › Plugins and the renderer log, not in `plugin_reload`'s result, and the follower loads again at the next `revision`.
- With `load: "manual"` (ADR-0084), the Host stays `Unloaded` until the user loads the plugin, so the follower loads nothing for it at start.
- The `followHostPlugins` JSDoc drops "A reload of a plugin that stays loaded does not reload its renderer entry" and states the folder plugin rules above.

## Part 6: docs and the meta skill

- `plugins/dia-meta/building-dia-plugins/SKILL.md`: the `renderer` row and the status bar note state that a folder plugin's renderer entry loads, that an override of a shipped plugin runs the shipped renderer entry, which specifiers it may import (Part 1), and that plain `.css` imports apply while the plugin is loaded. The folder still needs a `package.json` with `"type": "module"` at or above it (`src/host/plugins/plugin-sources.ts:119`).
- ADR-0099 in `docs/adr/`, a row in `docs/adr/README.md`, and ADR-0084's status line "amended by ADR-0099": its consequence "a Host reload of a loaded plugin does not reload its renderer entry" no longer holds for folder plugins.

## Tests

- `src/host/plugins/renderer-bundles.test.ts`: a fixture folder with `renderer.tsx` importing `react`, `@dia/renderer-plugin`, `./panel.tsx` and `./panel.css` builds, the code requires `react`, and `css` holds the rule; an import of `lodash`, `@shared/domain`, `@dia/plugin` and `./missing` each fails with the specifier in the message; a failing `use` keeps the previous bundle and revision.
- `src/renderer/src/plugins/folder-entries.test.ts`: `evaluateBundle` on a built fixture that uses a default import of `react`, `import * as Effect from 'effect'` and a named import from `lucide-react`, run against the real `loadSharedModule`, returns a module whose `default` is a function and whose components receive the test's `react` module.
- `src/renderer/src/plugins/renderer-plugins.test.ts`: the follower loads a folder plugin the Host already lists `Loaded` when the follower starts, without a status event; loads a new folder plugin name once the Host lists it `Loaded`; reloads its renderer entry when the bundle's `revision` changes, does not load it while the Host lists it `Loading`, leaves a shipped name overridden by a folder on its bundled entry, and unloads it when the Host lists it `Unloaded`.
- `src/host/plugins/renderer-bundles.test.ts` also: a successful load of a manifest without `renderer` removes the kept bundle; a shipped name whose override names `renderer` compiles nothing and logs the warning.
- `src/host/plugins/host-plugins.test.ts`: a reload of a `Loaded` folder plugin with a renderer entry returns `Loaded` with no `reloadError`.
- Success criteria 1, 2, 4, 5 and 7 are checked in the running app with `verify-in-app`.

## Evidence

A spike (`.spike/run.mjs`, not committed) built a fixture `renderer.tsx` that imports `effect` as a namespace, `useState` from `react`, a relative `./panel.tsx` and a `.css` file, with esbuild `0.28.2` and the options in Part 2. Output: `outputFiles: [ 'renderer.js', 'renderer.css' ]`; the code calls `require` for `effect`, `react` and `react/jsx-runtime`; running it with `new Function` and a fake `require` returned a `default` function whose component rendered `{"type":"p","props":{"children":3}}`; a fixture importing `lodash` failed with `.spike/fixture/bad.tsx: "lodash" is not a module dia shares with plugins`. The spike also built a `card.module.css` fixture to `.card_card`. It used fake modules; interop with the real `react` and `effect` modules is checked by `folder-entries.test.ts`.

## Design rationale

**The Host builds; the renderer runs.** The renderer has no file system access, and the Host already reads override folders. Building inside the Host load makes a renderer compile error behave like a host compile error: `plugin_reload` reports it and the previous version keeps running.

**`within` wraps the load.** The bundle is kept only when the whole load succeeds, the same shape as `PluginModules.transact`. The loader does not order a build step and a commit step itself.

**CommonJS module run with an injected `require`.** deepseek-harness runs plugin bundles as factories that receive `require` (`packages/client/tsdown.client.ts:2-6`). This needs no blob URLs, no global object and no generated shim module per shared specifier, which paperclip needs because it loads ESM (`ui/src/plugins/slots.tsx:296-404`).

**A fixed list of shared modules.** deepseek-harness uses a fixed table (`packages/client/web/src/platform.ts:8-14`). A folder plugin has no `node_modules`, so a bare import outside the list cannot resolve; refusing it at build time gives a message instead of a failure in the window.

**`RendererBundles` owns the rule for which loads compile.** It decides from the shipped manifests it read at startup and the manifest being loaded, so `HostPlugins` makes one call per load and a load that stops qualifying removes the old bundle in the same place that keeps new ones.

**Shipped plugin names keep the bundled renderer entry.** Shipped renderer entries import modules outside Part 1 (`@xterm/*`, `@dnd-kit/*`), so building an override of `dia-terminals` from its folder would fail a load that works today. Changing a shipped plugin's renderer entry goes through creator mode (ADR-0088) and a rebuild.

**Styling with components and CSS Modules, without Tailwind.** Tailwind generates classes from `@source '../../../plugins'` (`src/renderer/src/index.css:6`) when dia is built, so a class only a folder plugin uses is not in dia's CSS. Folder plugins compose the components `@dia/renderer-plugin` exports and style the rest with `.module.css` or `.css` files, which dia adds while the plugin is loaded. deepseek-harness styles its client plugins the same way: CSS Modules (`packages/client/tsdown.client.ts:444`), shared UI components in its module table, and a `<style data-plugin>` element per stylesheet that is removed when the plugin is disposed (`packages/client/ui-renderer/README.md:50-52`). Decided by the user on 2026-12-08.

**No sandbox.** A folder plugin's host entry already runs in the Host with Node access. Its renderer entry runs with the same trust.

## Rejected alternatives

**Prebuilt ESM shipped by the plugin author** (paperclip). Rejected by the user: dia loads `host.ts` without a build step, and renderer entries match.

**ESM through blob URLs and generated shim modules** (paperclip). Rejected: more parts than an injected `require` for the same result.

**Custom-scheme URLs (`dia://app/plugins/...`) served by main.** Rejected: main does not know override folders, and relative imports would need a module server.

**Build overrides of shipped plugins from their folder too.** Rejected by the user on 2026-12-08: see "Shipped plugin names keep the bundled renderer entry".

**Compile Tailwind in the Host for each folder plugin.** Rejected by the user on 2026-12-08: it adds a Tailwind compiler to the Host, and deepseek-harness shows CSS Modules plus shared components cover plugin styling.

## Refinement Record

**Round 1**

Applied:
- *Correctness, blocker* — a reload of a `Loaded` plugin publishes no `PluginStatusChanged` (`plugin-registry.ts:390, 407-411`). `within` now publishes it, and `rendererRevision` moved from `PluginLoaded` to `PluginInfo`, which `HostPlugins.list` fills.
- *Correctness, blocker* — `reconcile` drops names the renderer does not list (`renderer-plugins.ts:95`). The catalog now holds a `Ref` of folder plugin names that `reconcile` refreshes from `host.list()` first, and startup awaits one list.
- *Correctness, blocker* — building overrides of shipped plugins would fail loads that work today. Folder builds apply only to names dia does not ship (success criterion 7). Escalated below for the user to confirm.
- *Project rules, major* — `RendererBundle` moved to `src/shared/plugin/renderer-bundle.ts` (ADR-0013); the duplicated `manifest` field was dropped.
- *Avoid Temporal Decomposition, major* — `build` and `commit` replaced by `within`, following `PluginModules.transact`.
- *Correctness, major* — `esbuild` added as a pinned direct dependency.
- *Correctness, major* — the spike used fake modules; `folder-entries.test.ts` now runs against the real loaders.
- *Correctness, major* — `virtual:dia-plugin-exports` described as new `resolveId`/`load` work.
- *Project rules, major* — logging for `within` and `evaluateBundle` specified.
- *Project rules, major* — ADR index row, ADR-0084 status line and the changed IPC files listed.
- *Minor* — follower records a revision only after a successful load; `@dia/plugin` refused; Tailwind open question states its default; `package.json` requirement noted; `code` documented as opaque.

Escalated:
- *Strategic Programming / behaviour* — whether an override of a shipped plugin builds its renderer entry from the folder. Constraint: shipped renderer entries import modules outside Part 1. The user chose at the gate (2026-12-08): shipped names keep the bundled renderer entry.

**Round 2**

Applied:
- *Correctness, blocker* — no RPC carries a folder plugin's manifest; `PluginDescription` lacks `renderer` and `api`. `manifest` restored on `RendererBundle` (reverses round 1's removal).
- *Correctness, blocker* — a renderer entry read before the Host has a bundle would start `Failed`, and `reconcile` never retries `Failed` (`renderer-plugins.ts:108`). A name now enters the renderer catalog only with a bundle.
- *Correctness, major* — `clearOverride` only edits settings (`plugin-sources.ts:129-132`). The follower now unloads a name when the Host stops listing it `Loaded` with `origin: 'override'`.
- *Correctness, major* — `PluginLoader.load` receives no origin. The wrap moved to `HostPlugins`, with `PluginSources.hasDefault`.
- *Correctness, major* — nothing called `forget`. Removed: every load rebuilds, and the renderer reads bundles only for `Loaded` plugins.
- *Information Hiding, major* — `PluginInfo.rendererRevision` dropped; the follower compares the bundle's `revision`.
- *Minor* — the publish moved to the `HostPlugins` loader, so `RendererBundles` has no `EventHub` dependency; the `Loaded`-before-publish ordering and the `Waiting` case are stated.

**Round 3**

Applied:
- *Correctness, blocker* — `reconcile` dropped unknown names (`renderer-plugins.ts:95`) and the queue was seeded from `renderer.list()` only (`:134-135`), so no folder plugin was ever followed. The filter is removed and the queue is seeded from both lists.
- *Correctness, major* — the wrapper had no manifest; `within` now runs inside `loader.load`'s `use`, where `loaded.manifest` exists.
- *Correctness, major* — a load that stops qualifying (no `renderer`, or a shipped name) left the old bundle readable. `within` now removes the kept bundle on such a successful load.
- *Correctness, major* — `hasDefault` beside a second `resolve` could disagree with the root the registry resolved. Replaced by `PluginSources.isShipped`; origin follows from "not shipped".
- *Information Hiding, minor* — the "should this load compile" predicate moved into `RendererBundles.within`.
- *Minor* — the warning for a shipped override that names `renderer`; renderer-side failures and their retry stated; `manual` mode stated; RPC handler and layer wiring named; skills to run listed.

**Implementation**

Changed while building, 2026-12-08:
- `isShipped` moved from `PluginSources` into `RendererBundles`, which reads the shipped manifests anyway for their `exports`.
- `RendererBundle` gained `imports`, so the renderer loads the modules the build recorded instead of searching `code` for `require` calls.
- `ReadRendererBundle` returns `NullOr`, because `contextBridge` drops an `Option`'s prototype.
- `loadSharedModule` returns an `Effect`; an `async` function fails the `asyncFunction` Effect diagnostic.
- The `host-plugins.test.ts` case asserts the reload's status instead of the `PluginStatusChanged` event: a reload also publishes that event when only `memoryBytes` changes, so the event cannot show that the revision change published it.
- Success criterion 2 no longer keeps the page open across a reload. The registry closes the running version before it opens the new one, so the page's `PagesSlot` entry is removed and `layout` closes the page, as ADR-0061 states and as deepseek-harness does (`ui-layout/src/client/stores.ts`, `retainMainPanels`).
