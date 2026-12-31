# Plugin extension points

Issue: draekien/dia#443. Scope: layer (the plugin API of the renderer and the Host). Delivered as pull requests 2, 3 and 4 of the stack; pull request 1 is the audit (`docs/designs/plugin-kernel-audit.md`) and the ADRs. The other moves out of `src/` are issues under #494.

Lets any plugin declare a place other plugins draw in or an operation other plugins intercept, and lets any plugin replace, wrap or change what another plugin contributes, with no change in `src/`.

## Requirements

1. A plugin declares a slot with props and a second plugin fills it, with no change in `src/`.
2. A folder plugin adds a badge to every thread row; unloading it restores the original rows.
3. A plugin replaces the sidebar while `dia-threads` stays loaded. If the replacement throws while drawing, the `dia-threads` sidebar is drawn.
4. Settings › Plugins names each plugin that replaces, wraps or changes UI, and what it affects.
5. A plugin stops an operation through a hook another plugin declared.
6. The header, session rail, right panel and bottom panel and their shortcuts work and look as before, no file under `src/renderer` contains them, and a plugin can add a header button.

The user chose (2026-12-31) that any plugin may replace or wrap any slot's content or list entry without the owner opting in.

## ADRs

New: ADR-0112 (slots), ADR-0113 (hooks), ADR-0114 (header, rail and panels), ADR-0115 (API version) and ADR-0116 (what stays in the kernel).

| Existing ADR | Change |
| --- | --- |
| 0031 | Superseded: a slot is no longer one of a closed set filled by one plugin |
| 0040 | Superseded: `main` and `main.header` have no kernel default; `dia-layout` draws their content and the thread slot, and `dia-chat` adds the transcript width button |
| 0061 | Amended: a list entry can be changed by a plugin that did not add it, and can carry a component where it carried only data |
| 0019 | Amended: the header, rail and panels leave the kernel; capabilities found by the audit are added to the kernel table |
| 0032 | Amended: at 0.x with minor 1 or higher, a plugin's patch version must be at most the host's; adding an export no longer refuses older plugins |
| 0097 | Amended: the original UI shortcut is not registered with `useHotkey` |
| 0109 | Amended: the session rail is part of `dia-chat`, not the kernel |

## Part 1: Slots (pull request 2)

### Interface

`@dia/plugin` (platform-neutral, importable from a plugin's exported modules), re-exported by `@dia/renderer-plugin` with `ListSlot`, because a folder plugin's renderer entry can import the second and not the first:

```ts
/** A place one component is drawn, with the props its owner passes. */
export interface SingleSlot<Props extends object> {
  readonly _tag: 'SingleSlot'
  readonly name: string
  readonly _props?: (props: Props) => Props
}
export const SingleSlot = {
  /** Prefix `name` with the owning plugin's name: `threads.row`. */
  make: <Props extends object = Record<never, never>>(name: string): SingleSlot<Props>
}
```

Two keys with the same name are the same slot. A folder plugin cannot import from another folder plugin, so it makes its own key with that slot's name and props.

`@dia/renderer-plugin`:

```tsx
/**
 * Draws `of`: the highest-priority filler, else `children`, else `empty`, inside every wrapper.
 * `children` is the owner's own content. `empty` is a notice shown while there is nothing to draw.
 */
function Slot<Props extends object>(
  input: {
    readonly of: SingleSlot<Props>
    readonly children?: ReactNode
    readonly empty?: ReactNode
  } & (Record<never, never> extends Props
    ? { readonly props?: NoInfer<Props> }
    : { readonly props: NoInfer<Props> })
): ReactNode

fillSlot<Props extends object>(ctx, slot: SingleSlot<Props>, component: ComponentType<Props>,
  options?: { readonly priority?: number }): Effect<void, never, Scope>

wrapSlot<Props extends object>(ctx, slot: SingleSlot<Props>,
  wrapper: ComponentType<Props & { readonly children: ReactNode }>,
  options?: { readonly order?: number }): Effect<void, never, Scope>

changeEntry<E extends ListEntryFields>(ctx, slot: ListSlot<E>, entry: ListEntryKey,
  change: (entry: ListEntry<E>) => ListEntry<E> | undefined,
  options?: { readonly order?: number }): Effect<void, never, Scope>

useSlotContributions(): ReadonlyArray<SlotContribution>
```

`declareList`, `addEntry` and `useList` keep their signatures. `useList` returns changed entries. `declareList`'s `onRemove` also runs when an entry stops being listed because a change or the original UI hides it, and its doc comment says so.

### Rules

| Case | Result |
| --- | --- |
| Two fillers, different `priority` (default 0) | The higher one is drawn; the other stays registered and is drawn when the higher one is released |
| Two fillers, equal `priority` | A filler from a plugin dia does not ship is drawn before one from a shipped plugin; otherwise the first by plugin name is drawn |
| One plugin fills a slot twice at equal `priority` | The last one registered is drawn |
| `fillSlot` or `wrapSlot` before anything draws the slot | Accepted; a slot has no declaration step |
| A filler throws while drawing | That occurrence draws the next filler, then `children` |
| Every filler throws and the owner passes no `children` | The "plugin failed" card with Try again is drawn |
| `children` throws while drawing | The "plugin failed" card is drawn in its place, inside every wrapper; no wrapper or filler is blamed, and the card reads "This failed to show". An owner that wants something else drawn puts its content in its own `PluginBoundary` |
| A wrapper throws while drawing | That occurrence draws the wrapped content without the wrapper |
| Two wrappers | The lower `order` is outside; ties by plugin name, then registration order |
| `changeEntry` returns `undefined` | The entry is hidden |
| `changeEntry` returns another `key` or `id` | The list restores the original `key` and `id` and logs a warning with the plugin and entry |
| `changeEntry` names an entry that is not there | Nothing happens until it is added |
| `change` throws | Logged; the entry is unchanged |
| A changed `component`, `icon` or `content` throws while drawing | That occurrence draws the entry's previous value of that field; when there was none, the error reaches the list's owner, which draws what it draws for a failed entry |
| Another changed function throws, such as `matches` | It fails as the owner's own code would; `useList` guards only fields that are drawn |
| Two changes to one entry | Applied in `order` (default 0, as for wrappers), ties by plugin name, then registration order; each receives the previous result |
| An entry is hidden by a change or the original UI | The list calls the owner's `onRemove`, so `dia-layout` closes a page in view |
| Any contribution's plugin unloads | Its contribution is released with its scope |

`change` runs once per entry and set of changes, not per render, so a `component` it creates keeps its identity. `order` can change, which moves the entry.

Adding, releasing or failing a wrapper or filler changes the element tree around the content, so the content mounts again and loses its component state (a draft held in `useState`, a scroll position). State held in an atom is kept.

The badge of requirement 2 as a complete renderer entry of a folder plugin:

```tsx
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { ThreadRowSlot } from '@dia-plugin/dia-threads/slots'
import { wrapSlot } from '@dia/renderer-plugin'

const setup: PluginSetup<PluginServices> = (ctx) =>
  wrapSlot(ctx, ThreadRowSlot, ({ paneId, children }) => (
    <>
      {children}
      <span className="text-muted-foreground text-xs group-data-[collapsible=icon]:hidden">{paneId.slice(0, 4)}</span>
    </>
  ))

export default setup
```

### Slots in this pull request

- `ThreadRowSlot = SingleSlot.make<{ readonly paneId: PaneId }>('threads.row')` in `plugins/dia-threads/slots.ts`: the content inside a thread row's button (status dot, name, second line). A filler or wrapper draws nothing interactive there. The slot is not drawn while the row is being renamed. The button keeps its own accessible name, so text a wrapper adds is not announced.
- The kernel's `ROOT`, `SIDEBAR`, `MAIN`, `MAIN_HEADER` and `MAIN_TAB` become the constants `RootSlot` (`root`), `SidebarSlot` (`layout.sidebar`), `MainSlot` (`layout.main`), `HeaderSlot` (`layout.header`) and `ThreadSlot` (`layout.thread`). `SlotName` is removed.
- In pull requests 2 and 3 only, `setKernelDefault<Props extends object>(slot: SingleSlot<Props>, component: ComponentType<Props>)` stays inside the kernel, and `<Slot>` uses a slot's kernel default as `children` when the owner passes none. `main.tsx` sets it for `MainSlot` and `HeaderSlot`; the header's is wrapped in a `PluginBoundary` that draws nothing on failure, as today.

### Entries that are only data today

`CommandEntry`, `ThreadRowMenuEntry`, `PluginPageAction`, `Page` and `SettingsPage` extend one shape, drawn by one component:

```tsx
export interface EntryLabel {
  /** The accessible name and the search text. */
  readonly label: string
  /** Drawn in place of the label. Hidden from assistive technology, which reads `label`. */
  readonly content?: ComponentType
}
<EntryLabelContent at={CommandsSlot.name} entry={command} />
```

`EntryLabel` is a type in `@dia/plugin`, because the exported `slots.ts` modules that extend it cannot import `@dia/renderer-plugin`. `EntryLabelContent` is exported by `@dia/renderer-plugin`.

Each type keeps its own `icon` field, drawn by its owner as today. `content` is drawn inside the owner's button or menu item, so it draws nothing interactive. If it throws, `label` is drawn.

### Settings › Plugins

```ts
type Drawn = { readonly _tag: 'Drawn' }
type Failed = { readonly _tag: 'Failed'; readonly message: string }

type SlotContribution = { readonly plugin: string } & (
  | {
      readonly _tag: 'Fill'
      readonly slot: string
      readonly state:
        | (Drawn & { readonly hides: string | undefined })
        | (Failed & { readonly hides: string | undefined })
        | { readonly _tag: 'Behind'; readonly plugin: string }
    }
  | { readonly _tag: 'Wrap'; readonly slot: string; readonly state: Drawn | Failed }
  | {
      readonly _tag: 'Change'
      readonly list: string
      readonly entry: ListEntryKey
      readonly state: Drawn | Failed
    }
)
```

`state.hides` is the plugin whose filler would be drawn otherwise. `Failed` means at least one occurrence failed since the plugin loaded.

The expanded row of a plugin dia does not ship lists every fill, wrap and change it makes. The row of a shipped plugin lists every wrap and change it makes, and a fill only when it hides another plugin's. Examples: `Replaces layout.sidebar from dia-threads`, `Fills weather.card`, `Not drawn in layout.sidebar, other is drawn instead`, `Wraps threads.row`, `Changes command-palette.commands › dia-settings/settings`, `Failed to draw threads.row: Cannot read properties of undefined`, `Failed to change command-palette.commands › dia-settings/settings: boom`.

### Original UI

A replacement of `root`, or a change that hides the Settings dialog, can leave the user with no way to unload the plugin that did it, and an override is kept across restarts. `Mod+Alt+Shift+O`, handled in `app.tsx` by a capture-phase `keydown` listener on `window` that matches `event.code === 'KeyO'`, makes the window ignore every contribution of a plugin dia does not ship: fillers, wrappers, changes, list entries and the `<style data-dia-plugin>` elements of folder plugins. The listener is not a `useHotkey` registration, because an open dialog suspends those (ADR-0097) and a plugin's dialog that cannot be closed is one case the shortcut is for. The window receives no key event while the focus is inside an iframe, so the shortcut does nothing there. A kernel strip above `root`, a draggable row that leaves `--titlebar-controls-inset` free, then says "Showing dia's original UI" with the button "Show plugins again". The mode is not saved. It changes what is drawn, not what is listed: `useSlotContributions` returns the same contributions and states as with the mode off, so Settings › Plugins still names the plugin to unload. `startRendererPlugins` supplies the names of the shipped plugins.

### Plugin API version

`PLUGIN_API_VERSION` goes from 0.0.70 to 0.1.0. An added export increments the patch version and needs no `plugin.json` change. A removed or changed export increments the minor version.

`isApiCompatible` ignores the patch version today when the minor version is above 0, so a plugin written for 0.1.5 would load on a 0.1.0 host and fail on a missing import. The rule becomes: at 0.x with minor 1 or higher, the minor versions are equal and the plugin's patch version is at most the host's.

| Pull request | Version | Reason |
| --- | --- | --- |
| 2 | 0.1.0 | `SlotName` and the old slot constants are removed |
| 3 | 0.1.1 | `HookKey`, `runHook` and `intercept` are added |
| 4 | 0.2.0 | rail and panel exports are removed |

31 of the 35 commits to `src/shared/plugin/manifest.ts` since 2026-11-14 changed only this constant, and each changed every `plugin.json`.

## Part 2: Hooks (pull request 3)

### Interface

`@dia/plugin`; `HookKey` is also exported by `@dia/renderer-plugin`:

```ts
/** An operation its owner lets other plugins intercept. Same-process only. */
export interface HookKey<Input, Output, Failure = never> {
  readonly _tag: 'HookKey'
  readonly name: string
  readonly _types?: (types: [Input, Output, Failure]) => [Input, Output, Failure]
}
export const HookKey = {
  make: <Input, Output, Failure = never>(name: string): HookKey<Input, Output, Failure>
}

interface PluginServices {
  /** Runs `operation` inside every interceptor of `key`. */
  readonly runHook: <I, A, E, R>(
    key: HookKey<I, A, E>,
    input: NoInfer<I>,
    operation: Effect<NoInfer<A>, NoInfer<E>, R>
  ) => Effect<A, E, R>
  /** Intercepts `key` until the calling scope closes. */
  readonly intercept: <I, A, E>(
    key: HookKey<I, A, E>,
    handler: (input: I, next: Effect<A, E>) => Effect<A, E>,
    options?: { readonly order?: number }
  ) => Effect<void, never, Scope>
}
```

One operation covers every use:

| Use | Handler |
| --- | --- |
| Observe | `(input, next) => log(input).pipe(Effect.andThen(next))` |
| Stop | `(input, next) => Effect.succeed(toolError('Blocked by dia-policy'))` |
| Change the result | `(input, next) => Effect.map(next, redact)` |
| Retry | `(input, next) => Effect.retry(next, { times: 1 })` |
| Change a value before it is used | The owner runs a hook whose `Output` is its `Input`: `ctx.runHook(PromptHook, prompt, Effect.succeed(prompt))` |

### Rules

- Lower `order` is outside (default 0); ties by plugin name, then registration order. `runHook` uses the interceptors present when it starts.
- `next` runs the rest of the hook in the handler's fiber. Running it twice runs the operation twice.
- An interceptor that dies makes `runHook` die with its defect, even when an outer interceptor catches it. The defect is logged once, with the plugin and key of the interceptor it started in; a defect of the operation is not logged as an interceptor's.
- An interceptor that dies before `next` stops the operation. One that dies after `next` cannot undo it, and the log says the operation ran. An interceptor that checks a rule therefore checks it before `next`.
- When the scope that called `intercept` closes, a call that has not entered the interceptor skips it, including a call that started before. The scope waits up to `SERVICE_USE_TIME_LIMIT` (30 seconds) per interceptor for calls running the handler's own code, then interrupts them, and `runHook` dies with a defect that names the plugin and key.
- A call waiting in `next` is neither waited for nor interrupted: `plugin_reload` is itself a tool call, so waiting for it would stop a plugin that intercepts `tools.call` from being reloaded by an agent. A handler's code after `next` can run after its scope has closed, so it uses nothing the scope owns.
- While a plugin has not loaded yet, reloads or has failed to load, calls run without its interceptors. A plugin whose interceptor enforces a rule declares `"load": "eager"`.
- Interrupting `runHook` interrupts the interceptors and the operation.
- A hook does not cross processes. A renderer plugin follows Host state with `followHost` (ADR-0068).

### First hook

`ToolCallHook = HookKey.make<ToolCall, DiaToolResult>('tools.call')` in `plugins/dia-tools/tools.ts`, with `ToolCall = { tool: string, args: unknown, scope: ToolScope }`. `callTool` runs it after it has found the tool and decoded its arguments; `ToolCall.args` is a `structuredClone` of the JSON arguments the agent sent, and the operation uses the arguments decoded before the hook, so nothing an interceptor does to `args` changes the call. The user may have approved the call with those arguments. `callTool`'s existing `catchDefect` is outside `runHook`, so an interceptor that dies gives the agent a tool failure. `dia-tools` passes `ctx.runHook` to `makeMcpServer`, directly for `mcpServer` and through `serveMcp` for HTTP sessions.

`Runs.addLifecycleHook` stays as it is. Its `opened` call is replayed for runs already open and its work belongs to the run's scope; an interceptor has neither.

## Part 3: Header, rail and panels (pull request 4)

### Where each part goes

| Today in `src/renderer/src` | Goes to |
| --- | --- |
| `components/tab-header.tsx` (breadcrumb), `components/tab-content.tsx` (`TabContent`) | `plugins/dia-layout`, as the content of `HeaderSlot` and `MainSlot` |
| `hooks/use-previous.ts` | `plugins/dia-layout/hooks/` |
| `components/{session-rail,right-panel,bottom-panel}.tsx`, `lib/{session-rail,right-panel,bottom-panel}.ts`, `TranscriptWidthButton` | `plugins/dia-chat`, with React hooks in `plugins/dia-chat/hooks/` |
| `RailFact` | `components/fact-line.tsx`, exported as `FactLine`: a one-line labelled fact, with no knowledge of the rail |
| Rail and panel state (`lib/*.ts`) | `plugins/dia-chat/{session-rail,right-panel,bottom-panel}-state.ts`; the suffix separates each from the `.tsx` of the same name |
| `lib/tab-opened-from-new-agent.ts` | Removed: a prop of `ThreadSlot` |
| `setKernelDefault` | Removed: `dia-layout` passes the content as `<Slot>`'s `children`, with the header's in a `PluginBoundary` that draws nothing on failure |
| `NoLayoutPlugin` | Stays, in `components/no-layout-plugin.tsx` |
| `StartupStream`, `WindowStatus` | Stay, and are exported |

The modules from `lib/` that are not hooks import `@dia/renderer-plugin`, which `tsconfig.node.json` does not map. Each such `.ts` file in `plugins/dia-chat` is added to `include` in `tsconfig.web.json` and to `exclude` in `tsconfig.node.json`.

### Interface

`plugins/dia-layout/slots.ts`:

```ts
export const SidebarSlot = SingleSlot.make('layout.sidebar')
export const MainSlot = SingleSlot.make('layout.main')
export const HeaderSlot = SingleSlot.make('layout.header')
/** The thread or new-thread page in view. */
export const ThreadSlot = SingleSlot.make<{ readonly openedFromNewThread: boolean }>('layout.thread')
export interface HeaderAction {
  readonly id: string
  readonly order: number
  /** `paneId` is the thread in view, or undefined on a page and the new-thread page. */
  readonly component: ComponentType<{ readonly paneId: PaneId | undefined }>
}
export const HeaderActionsSlot = ListSlot.make<HeaderAction>('layout.headerActions')
```

The kernel constants of pull request 2 use these names already, so only the import path changes for a plugin that fills them. `dia-layout` declares `HeaderActionsSlot` and draws each entry in its own `PluginBoundary`, before `WindowStatus`; a button that throws is replaced by the retry button the status bar uses, `plugins/dia-layout/failed-entry.tsx`.

`plugins/dia-chat/slots.ts`:

```ts
/** Opens the right panel of a thread on a panel. Provided by dia-chat. */
export interface RightPanelControl {
  readonly open: (paneId: PaneId, panel: ListEntryKey) => void
}
export const RightPanelKey = ServiceKey.make('chat.rightPanel', isRightPanelControl)
```

`dia-chat` adds its header actions in the order they show today: transcript width (10), session rail (20), bottom panel (30), right panel (40). `dia-files` provides `FilesKey` inside `ctx.whenProvided([RightPanelKey], ...)`, because opening a file needs the panel. `dia-pull-requests` reads `RightPanelKey` with `useProvided`; while it is absent, a click on a pull request's link is not intercepted and opens the browser. `pull-requests-card.test.tsx` renders `RightPanel` today; it provides a `RightPanelKey` that records the calls to `open` instead.

`@dia/renderer-plugin` keeps `RootSlot` as its only slot, gains `FactLine`, `StartupStream`, `WindowStatus` and `atomRegistry` (the registry `RegistryContext` provides, for a plugin that sets an atom outside React), and loses every rail and panel export: `BottomPanel`, `RightPanel`, `openRightPanel`, `useRightPanelShows`, `SessionRail`, `RailChecklist`, `RailFact`, `RailCategory`, `RailRowView`, `groupRailRows`, `railRowKey`, `revealRailRow`, `unplacedRailRows`, `useRailLayout`, `useRailRowShown`, `useTabOpenedFromNewAgent`, `SidebarSlot`, `MainSlot`, `HeaderSlot`, `ThreadSlot`.

The `localStorage` keys (`dia.rail.open`, `dia.rail.hiddenParts`) do not change, so saved choices are kept.

## Internal decomposition

- **`src/renderer/src/lib/slot-contributions.ts`** — owns every fill, wrap and change: which one is drawn, order, failures and the original UI mode.
- **`src/renderer/src/lib/slots.tsx`** — owns how one slot is drawn and which error boundary surrounds each part.
- **`src/renderer/src/lib/list-slots.ts`** — owns list entries. `useList` replaces a changed `component` or `icon` with one that draws the previous value when it throws.
- **`src/shared/plugin/plugin-hooks.ts`** — owns interceptors and the calls in progress; the registry creates one per process and binds it into each plugin's context.

## Design rationale

**No declaration step for a single slot.** Drawing a slot is what makes it exist. A filler needs no waiting logic, and an owner that reloads finds the same contributions.

**No error for a second filler.** Every pair of fillers has a defined winner, so a plugin never fails to load because of what another plugin did, and the result does not depend on load order.

**One `changeEntry` instead of replace, wrap, hide and reorder for lists.** An entry is a value, so a function from entry to entry covers all four, and the owner's drawing code does not change.

**`next` is an effect, not a function of a new input.** The five uses need no second mechanism, and an owner that must not have its input changed gets that by default.

**A failed drawing falls back; a failed interceptor stops the operation.** A missing badge does no harm. A tool call that runs because the plugin meant to block it crashed does.

**Fall back per occurrence.** A row that throws for one thread does not remove the badge from the others.

## Rejected alternatives

- **deepseek-harness's five slot kinds.** `keyed` and `chain` select among entries by data; a dia list entry already carries a `matches` field where an owner needs it (`ToolCallView`). `hoc` is `wrapSlot` on every slot.
- **deepseek-harness's error on equal priority.** It makes one plugin's load fail because of another's.
- **Separate `emit`, `parallel`, `serial`, `bail` and `waterfall` dispatch, as in cordis.** `intercept` covers the uses dia has with one operation.
- **Overriding a shipped plugin's own renderer entry.** ADR-0099 decided against it; replacing its slots covers the need.

## Logging

Debug: a contribution added, released or changed; a hook run with interceptors. Info: original UI mode switched. Error: a contribution, `change` or interceptor that failed, with its plugin and slot or hook.

## Refinement record

### Round 1

**Applied**

- *Define Errors Out of Existence* (blocker) — `fillSlot` failed with `SlotFilledError` on equal priority; every pair of fillers now has a winner.
- *Correctness* (blocker) — `HookKey` had no member carrying its types, and `runHook` inferred them from the operation; added `_types`, `NoInfer` and the `R` channel.
- *Correctness* (blocker) — `change` returned `Omit<E, 'id'>`, which the list could not use; it returns the entry and the list restores `key` and `id`.
- *Correctness* (blocker) — a folder plugin's renderer entry cannot import `@dia/plugin`; `@dia/renderer-plugin` re-exports the key constructors.
- *Requirement 4* (blocker) — a wrapper-only plugin was not listed; every contribution of a plugin dia does not ship is listed.
- *Correctness* (blocker) — a failure in `children` was attributed to a wrapper, and the failure card's condition was not stated; both now have a row in the rules table.
- *Define Errors Out of Existence* (blocker) — `SlotContribution` allowed `message` without a failure; it is a discriminated union.
- *Correctness* (blocker) — original UI mode left folder plugins' CSS in the document; it now ignores it.
- *Correctness* (major) — an interceptor that died was skipped, so a broken blocker allowed the call; the operation now stops.
- *Correctness* (major) — draining was tied to the plugin closing, not to the scope that called `intercept`.
- *Correctness* (major) — the 10-second warning had no defined behaviour for a handler waiting on `next`; removed.
- *Correctness* (major) — the point in `callTool` where the hook runs was not stated.
- *Correctness* (major) — how a changed `component` falls back inside `useList`, what happens to a hidden page in view, and the loss of component state were not stated.
- *Accessibility* (major) — `content` could replace the accessible name; the thread row slot's behaviour while renaming was not stated. `icon` stays on each entry type.
- *Correctness* (major) — `isApiCompatible('0.1.0', '0.1.5')` returns `true`; the rule compares patch versions.
- *Project rules* (major) — the ADRs this design contradicts were not listed.
- *Wording and placement* (minor, six findings) — complete badge example, `Record<never, never>`, kernel constant names, file locations, how `dia-files` and `dia-pull-requests` use `RightPanelKey`, module descriptions by knowledge owned.

**Rejected**

- *Correctness* (blocker) — run `next` in its own fiber so its result can be kept when an interceptor dies. Rejected: an interceptor that dies now stops the operation, so no result has to survive it. `next` is an ordinary effect, which also allows a retry.

### Round 2

**Applied**

- *Correctness* (blocker) — pull request 2 had no content for `main` and `main.header`; the kernel defaults stay until pull request 4.
- *Correctness* (blocker) — an error in `children` would have reached a wrapper's boundary first, or replaced the window; `<Slot>` guards `children`. Applied without the proposed `failure` prop, because an owner can wrap its own content in `PluginBoundary`.
- *Correctness* (blocker) — draining waited for the operation, so an agent could not reload a plugin that intercepts `tools.call`; only the handler's own code is waited for.
- *Correctness* (blocker) — nothing closed a page hidden by a change; `onRemove` runs for a hidden entry.
- *Define Errors Out of Existence* (blocker) — a `Wrap` or `Change` could be `Behind`; each kind has its own states.
- *Correctness* (blocker) — an open dialog suspended the original UI shortcut; it has its own listener.
- *Correctness* (blocker, two findings) — `PluginSetup` needs a type argument, and `changeEntry` needs `E extends ListEntryFields`.
- *Correctness* (major) — an interceptor that dies after `next`, or inside an outer handler that catches the defect, was not covered.
- *Correctness* (major) — a changed `icon` had no fallback.
- *Project rules* (major) — ADR-0040 was contradicted and not listed.
- *Correctness* (major) — an interceptor could mutate the tool arguments. Applied with a clone of the JSON arguments rather than the decoded ones: `structuredClone` drops the prototype of a decoded value such as an `Option`.
- *Minor* (seven findings) — header action declaration and boundaries, `<Slot>`'s signature, the Settings example's names, the badge in the collapsed sidebar, the strip's drag region, `serveMcp`, the warning for a changed key.

**Rejected**

None.

### Round 3

**Applied**

- *Project rules* (blocker) — the `.ts` files moved from `lib/` would have failed `tsconfig.node.json`; the config change is stated.
- *Requirement 4* (major) — the original UI could have emptied the contribution list; it changes only what is drawn.
- *Requirement 4* (major) — wraps and changes made by a shipped plugin were not listed.
- *Correctness* (major) — `EntryLabel`'s module was not stated, and an exported `slots.ts` cannot import `@dia/renderer-plugin`.
- *Correctness* (major) — `dia-pull-requests` draws a link, not a button; its behaviour without `RightPanelKey` and its test were wrong or missing.
- *Minor* (five findings) — cordis's five dispatch modes, the tie order of changes, the slot names, calls before a plugin loads, the physical key of the shortcut.

**Rejected**

- *Minimize Complexity* (minor) — cut the plugin API version rule. Rejected: under the current rule every added export changes `PLUGIN_API_VERSION` and all 36 `plugin.json` files, and refuses every folder plugin written before it. The user asked for a kernel that rarely changes to support a plugin.

### Checked by running

- The signatures of `Slot`, `fillSlot`, `wrapSlot`, `changeEntry`, `runHook`, `intercept` and `SlotContribution` compile under `tsconfig.web.json`, and seven wrong uses are refused.
- A prototype of `runHook` and `intercept` on the installed Effect version follows the rules for stopping, order, a death before and after `next`, a death an outer interceptor catches, a retry, closing during `next` and closing in the handler's own code.
- Not run: anything in React.
