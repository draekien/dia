---
name: building-dia-plugins
description: Write, load and reload a dia plugin (plugin.json, host entry, @dia/plugin imports) with the plugin_override and plugin_reload tools. Use when asked to add a feature to dia itself, change how dia behaves, or create, fix or debug a dia plugin.
---

# Building dia plugins

Scope: plugins that the dia app runs in its Host process. `references/api.md`, in the directory of this `SKILL.md`, lists every export of `@dia/plugin` with its documentation and states the plugin API version of the installed dia. dia rewrites `references/api.md` when the installed dia exports a different API; When a new dia ships a changed `SKILL.md`, dia merges the change into this copy at start and commits the result, keeping your edits; when your edits and dia's change touch the same lines, dia opens a Creator thread to combine them instead.

## Plugin folder

A plugin is a folder that holds `plugin.json` and a host entry module written in TypeScript. dia loads the TypeScript source directly; there is no build step.

```
weather/
├── package.json      { "type": "module" }
├── plugin.json
└── host.ts
```

- dia refuses a folder that does not resolve to a `package.json` with `"type": "module"`, looked up from the plugin folder towards the file system root. Put that `package.json` in the plugin folder when no parent folder has one.
- The folder needs no `node_modules`. dia supplies `effect` and `@dia/plugin` to the host entry at runtime, so the plugin uses the same copies dia uses. The "Renderer entry" section lists what dia supplies to a renderer entry.
- Create the files with the Write tool. Place the folder where it stays under version control, for example `plugins/<name>/` in the meta repo, the git repository that holds this skill at `plugin/skills/building-dia-plugins/`.

## plugin.json

```json
{
  "name": "weather",
  "api": "<the version at the top of references/api.md>",
  "category": "feature",
  "host": "host.ts",
  "load": "lazy"
}
```

| Key | Rule |
| --- | --- |
| `name` | Lowercase letters, digits and hyphens, starting with a letter. dia refuses a plugin whose `name` differs from the name it is loaded under. Do not start a new plugin's name with `dia-`: the plugins dia ships use that prefix, and an override under a shipped plugin's name replaces that plugin. |
| `api` | The plugin API version stated at the top of `references/api.md`. dia `0.3.3` loads a plugin whose `api` is `0.3.0` to `0.3.3`, and refuses `0.3.4` and `0.2.9`: the first two numbers must be equal and the last at most dia's. |
| `category` | `feature` for a plugin you write. `adapter` is for plugins that connect dia to an agent. |
| `host` | Path of the host entry module, relative to the plugin folder. |
| `renderer` | Path of a renderer entry module (`.ts` or `.tsx`). See the "Renderer entry" section. An override of a plugin dia ships runs the renderer entry built into dia, not the folder's. |
| `inject` | Service key names the plugin reads with `ctx.inject`. dia reopens the plugin when a provider of one of those keys changes. |
| `exports` | `.ts` files, relative to the plugin folder, that other plugins import as `@dia-plugin/<name>/<path without .ts>`. Other plugins can import only the files listed here. |
| `load` | `eager` finishes loading before dia reports ready; `lazy` (the default) loads in the background after that; `manual` stays unloaded until the user loads it in Settings › Plugins. |

## Host entry

The host entry's default export is a `PluginSetup<HostPluginContext>`: a function from the plugin context to an `Effect`. dia runs the effect in a `Scope` that belongs to the plugin and closes that `Scope` when the plugin unloads or reloads.

```ts
import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { Effect } from 'effect'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.logInfo('Weather plugin closed', { plugin: ctx.name }))
    yield* Effect.logInfo('Weather plugin opened', { plugin: ctx.name, dataDir: ctx.dataDir })
  })

export default setup
```

- Import dia's types and values from `@dia/plugin` and the `@dia-plugin/<plugin>/<file>` exports of the plugins dia ships. A plugin cannot import dia's `src/` files.
- Acquire every resource in the setup `Scope` (`Effect.acquireRelease`, `Effect.addFinalizer`, `Effect.forkScoped`), so closing the `Scope` releases it. A timer or listener created outside the `Scope` keeps running after a reload.
- `ctx.dataDir` is a directory for the plugin's own files. It survives reloads and restarts.
- `HostPluginContext` in `references/api.md` lists the rest of the context: `ctx.provide`, `ctx.inject`, `ctx.whenProvided`, `ctx.runHook`, `ctx.intercept`, `ctx.serve`, `ctx.events`, `ctx.activities`, `ctx.database` and others.

## Intercept another plugin's operation

A plugin declares a hook with `HookKey.make` and runs an operation through it with `ctx.runHook`. Any other plugin of the same process changes that operation with `ctx.intercept`. dia ships two hooks: `ToolCallHook` of `dia-tools`, around every call of a dia tool, and `SystemPromptHook` of `dia-runs` (`@dia-plugin/dia-runs/runs`), which adds lines to a run's system prompt. A plugin in the override folder makes its own key with the same name and types:

```ts
import { HookKey, type HostPluginContext, type PluginSetup } from '@dia/plugin'
import { type DiaToolResult, type ToolScope, toolError } from '@dia-plugin/dia-tools/tool'
import { Effect } from 'effect'

interface ToolCall {
  readonly tool: string
  readonly args: unknown
  readonly scope: ToolScope
}

const ToolCallHook = HookKey.make<ToolCall, DiaToolResult>('tools.call')

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  ctx.intercept(ToolCallHook, (call, next) =>
    call.tool === 'plugin_reload' ? Effect.succeed(toolError('Blocked by my-policy')) : next
  )

export default setup
```

| Handler | Result |
| --- | --- |
| `(call, next) => Effect.logInfo(call.tool).pipe(Effect.andThen(next))` | Observes the call. |
| `() => Effect.succeed(toolError('Blocked by my-policy'))` | Stops the call: `next` does not run. |
| `(call, next) => Effect.map(next, redact)` | Changes the result. |
| `() => Effect.die('bug')` | The call fails, and the log names the plugin. |

- Check a rule before `next`. A handler that dies after `next` cannot undo what `next` did.
- Set `"load": "eager"` in the `plugin.json` of a plugin that enforces a rule. Calls run without its interceptor until it has loaded, and while it reloads.
- Code after `next` can run after the plugin has closed. Do not use anything the setup `Scope` owns there.

## Renderer entry

A renderer entry runs in dia's window and adds pages, panels, slot fillers and status bar entries. Its default export is a `PluginSetup<PluginServices>`, run in a `Scope` that closes when the plugin unloads or reloads.

For a plugin dia does not ship, the Host compiles the renderer entry and the files it imports with esbuild each time the plugin loads. There is no build step and the folder needs no `node_modules`.

- A renderer entry may import these modules, which dia supplies: `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `effect`, `effect/reactivity`, `@effect/atom-react`, `@tanstack/react-hotkeys`, `lucide-react` and `@dia/renderer-plugin`.
- It may also import `.ts`, `.tsx`, `.css` and `.module.css` files inside the plugin folder, and `@dia-plugin/<plugin>/<file>` exports of the plugins dia ships, such as `@dia-plugin/dia-layout/slots`. CSS cannot load an image or font file with `url(./sun.svg)`; that fails the load. Use a `data:` URL or an icon from `lucide-react` instead.
- Types from `@dia/plugin` are imported with `import type`. Any other import, including a value import from `@dia/plugin`, fails the load with the file and the specifier in the message.
- A compile error fails the load in the same way. `plugin_reload` returns the message and the previous version keeps running.
- Style the UI with the components `@dia/renderer-plugin` exports. Write CSS for anything else: a `.module.css` file's class names are local to the plugin (`import styles from './card.module.css'`, then `className={styles.card}`). dia adds the plugin's CSS to the window while the plugin is loaded. Tailwind classes that dia itself does not use are not available.
- `plugin_reload` reloads the renderer entry together with the host entry. State inside the plugin's React components is lost on each reload, and a page of the plugin that is open closes; open it again from the sidebar to see the new version.
- A failure while the renderer entry runs shows in Settings › Plugins, not in `plugin_reload`'s result.

## Change what dia draws

A renderer entry can replace, wrap or change what dia or another plugin draws, with functions from `@dia/renderer-plugin`. Each lasts until the plugin unloads. This renderer entry adds the first four characters of the thread's id to every thread row:

```tsx
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { wrapSlot } from '@dia/renderer-plugin'
import { ThreadRowSlot } from '@dia-plugin/dia-threads/slots'

const setup: PluginSetup<PluginServices> = (ctx) =>
  wrapSlot(ctx, ThreadRowSlot, ({ paneId, children }) => (
    <>
      {children}
      <span>{paneId.slice(0, 4)}</span>
    </>
  ))

export default setup
```

| Call | Result |
| --- | --- |
| `fillSlot(ctx, SidebarSlot, MySidebar)` | `MySidebar` is drawn in place of the sidebar. When it throws, the original is drawn. |
| `wrapSlot(ctx, ThreadRowSlot, Badge)` | `Badge` is drawn around every thread row's content, which it receives as `children`. When it throws, the content is drawn without it. |
| `changeEntry(ctx, CommandsSlot, { plugin: 'dia-settings', id: 'settings' }, (entry) => ({ ...entry, label: 'Preferences' }))` | The command is listed with the new label. Return `undefined` to hide an entry. |
| `addEntry(ctx, CommandsSlot, { ..., content: MyLabel })` | `MyLabel` is drawn in place of the command's `label`; screen readers and search still use `label`. |

- `@dia/renderer-plugin` exports `RootSlot`, the whole window. `@dia-plugin/dia-layout/slots` exports the window's parts: `SidebarSlot`, `HeaderSlot`, `MainSlot` and `ThreadSlot`. Other slots and lists are in the owning plugin's `slots.ts`, for example `@dia-plugin/dia-threads/slots`.
- To let other plugins draw in your plugin, make a key with `SingleSlot.make<{ readonly city: string }>('weather.card')` and draw `<Slot of={WeatherCardSlot} props={{ city }}>your own content</Slot>`. A plugin that is not shipped with dia cannot be imported from, so another plugin makes its own key with the same name and props.
- Settings › Plugins lists what each plugin replaces, wraps and changes, and the error of one that failed to draw. When a plugin makes the window unusable, press Ctrl+Alt+Shift+O (Cmd+Alt+Shift+O on macOS) to show dia's original UI, and unload the plugin in Settings › Plugins.

## Header button

The header row is the row along the top of dia's content area. A plugin adds a button to its right end from the renderer entry with `addEntry` (see the "Renderer entry" section). This button copies the id of the thread in view:

```tsx
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, Button } from '@dia/renderer-plugin'
import { HeaderActionsSlot } from '@dia-plugin/dia-layout/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'

function CopyThreadId({ paneId }: { readonly paneId: PaneId | undefined }) {
  if (paneId === undefined) return null
  return (
    <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(paneId)}>
      Copy ID
    </Button>
  )
}

const setup: PluginSetup<PluginServices> = (ctx) =>
  addEntry(ctx, HeaderActionsSlot, { id: 'copy-id', order: 50, component: CopyThreadId })

export default setup
```

| Field | Rule |
| --- | --- |
| `id` | Unique within the plugin. |
| `order` | The lowest `order` is leftmost. dia's own buttons use 10 (transcript width), 20 (session details), 30 (bottom panel) and 40 (right panel). |
| `component` | Draws the button. It receives `paneId`, the thread in view, which is `undefined` on a page and on the new-thread page; return `null` there when the button acts on a thread. |

To open a panel of your plugin in the thread's right panel, call `open(paneId, { plugin: ctx.name, id: '<panel id>' })` on the value of `useProvided(RightPanelKey)`. `RightPanelKey` is in `@dia-plugin/dia-chat/slots`; the value is `undefined` while no chat plugin is loaded.

## Status bar entry

The status bar is the row along the bottom of dia's window. A plugin adds an entry to it from its renderer entry with `addEntry` (see the "Renderer entry" section).

```ts
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { StatusBarItemsSlot } from '@dia-plugin/dia-layout/slots'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { createElement } from 'react'
import { ClickCountEntry } from './click-count-entry'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const clicks = Atom.make(0).pipe(Atom.keepAlive)
    yield* addEntry(ctx, StatusBarItemsSlot, {
      id: 'clicks',
      order: 100,
      side: 'end',
      component: () => createElement(ClickCountEntry, { clicks })
    })
  })

export default setup
```

| Field | Rule |
| --- | --- |
| `id` | Unique within the plugin. |
| `side` | `start` puts the entry in the left group, `end` in the right group. |
| `order` | Sorts the entries in a group. The lowest `order` sits nearest the window edge. |
| `component` | A React component that draws the whole entry, including its tooltip and click action. Draw it as `<Button variant="ghost" size="sm">` from `@dia/renderer-plugin`, as dia's own entries do. |

- Unloading the plugin removes its entry. Reloading `dia-layout` draws the entry again without reloading the plugin.
- Create the state the entry shows in setup with `Atom.keepAlive`, as above. Without `keepAlive`, the state returns to its initial value whenever the status bar is drawn again, for example after `dia-layout` reloads.
- `plugins/dia-example/renderer.ts` and `plugins/dia-example/click-count-entry.tsx` in the dia repository hold the complete example.

## Load and reload

| Tool | Input | Effect |
| --- | --- | --- |
| `plugin_override` | `name`, `directory` (absolute path of the plugin folder) | Makes dia load plugin `name` from `directory`, then reloads it. A `name` that dia does not ship adds a new plugin. dia keeps the override across restarts. |
| `plugin_reload` | `name` | Loads the current source of the plugin again. Call it after each edit. |
| `plugin_clear_override` | `name` | Returns a plugin dia ships to the copy built into dia and reloads it. |

- A failed reload keeps the previous version running and returns the failure, for example a wrong `api` version, a syntax error or a failure in setup. Fix the source and call `plugin_reload` again.
- dia refuses a reload after the plugin's loads have added 100 MB to the Host's memory, and after a change to a file outside the plugin folder that the plugin imports. The plugin keeps running until dia restarts.
- A reload closes and reopens only the reloaded plugin and the plugins that inject a service it provides. Agent sessions keep running.
