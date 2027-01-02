# Session rail tray cards

> Superseded in part by ADR-0114: the session rail, right panel and bottom panel are in `plugins/dia-chat`, not `src/renderer/src`, and `RailFact` is `FactLine`.

Issue #411. Draws the session rail ("Session details", `Ctrl+Shift+B`) as registry `Card` tray cards, one card per category, where each category groups the rows that plugins add to one list slot. Builds on ADR-0061 (list slots) and ADR-0108 (registry components).

## Scope

- `dia-chat` replaces `RailCardsSlot` (`chat.railCards`) with `RailRowsSlot` (`chat.railRows`). There is no categories slot. The grouping rule is in `groupRailRows`, below.
- The kernel `SessionRail` draws one tray card per category. A row's component draws zero or more one-line `RailFact`s in the card's labelled facts grid.
- The six current cards become rows in four categories: Session, Tasks, Plan limits, Pull requests.
- Settings › Threads › Session details hides categories and rows.
- `dia-chat` gains a host entry that keeps the categories the renderer last reported; `dia-creator` registers the Creator-only `rail_categories` tool over it.

Out of scope: the right panel, the composer layout, the Pull request panel, drag reordering, per-agent visibility.

What the one-line rule removes from the rail: the reset time of each plan window (it moves to the meter's `title` and `aria-valuetext`), and the wrapped full text of task and background task descriptions, the compaction failure message, the PR title and a PR's read-failure message. Each is truncated, with its full text in `title`; for the compaction failure message, `title` is the only way to read the full text.

## Key Data Structures

`plugins/dia-chat/slots.ts`:

```ts
/**
 * A row on the session rail. `category` names the card the row joins (see `groupRailRows`).
 * `name` labels the row's checkbox in Settings › Threads › Session details. `component` draws zero
 * or more `RailFact`s for the visible pane, or `null`.
 */
export interface RailRow {
  readonly id: string
  readonly order: number
  readonly category: string
  readonly name: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

/** The session rail's rows, declared by the chat plugin. Add one with `addEntry(ctx, RailRowsSlot, row)`. */
export const RailRowsSlot = ListSlot.make<RailRow>('chat.railRows')
```

`src/renderer/src/lib/session-rail.ts` (kernel):

```ts
/** A row of `RailRowsSlot` as the rail reads it, with its list key. */
export type RailRowView = ListEntry<{
  readonly id: string
  readonly order: number
  readonly category: string
  readonly name: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}>

/** One card of the rail: `key` identifies the category, `title` is its heading, `rows` are in order. */
export interface RailCategory {
  readonly key: string
  readonly title: string
  readonly rows: NonEmptyReadonlyArray<RailRowView>
}

const RailHidden = Schema.Struct({
  categories: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.String)
})
```

`plugins/dia-chat/rail-categories.ts` (new module, listed in `dia-chat`'s `plugin.json` `exports`):

```ts
/** One card of the session rail as the renderer reports it: its title and its rows in order. */
export const RailCategoryReport = Schema.Struct({
  title: Schema.String,
  rows: Schema.Array(
    Schema.Struct({ plugin: Schema.String, id: Schema.String, name: Schema.String, order: Schema.Number })
  )
})
/** One reported card; see {@link RailCategoryReport}. */
export type RailCategoryReport = typeof RailCategoryReport.Type

/** Replaces the categories the dia-chat host entry holds with `categories`. Called by the dia-chat renderer. */
export const ReportRailCategories = Rpc.make('ReportRailCategories', {
  payload: { categories: Schema.Array(RailCategoryReport) }
})

/** The session rail's categories and rows as a window last reported them; `None` until the first report. */
export interface ReportedRailCategories {
  readonly current: Effect.Effect<Option.Option<ReadonlyArray<RailCategoryReport>>>
}

const isRailCategories = (value: unknown): value is ReportedRailCategories =>
  Predicate.hasProperty(value, 'current') && Effect.isEffect(value.current)

/** Provided by the dia-chat host entry. Read it with `ctx.whenProvided([RailCategoriesKey], …)`. */
export const RailCategoriesKey = ServiceKey.make('chatRailCategories', isRailCategories)
```

## Interface

### Kernel `src/renderer/src/lib/session-rail.ts`

| Export | Contract |
| --- | --- |
| `railRowKey(row: RailRowView): string` | `<plugin>.<id>`; the saved hide key of a row |
| `groupRailRows(rows: ReadonlyArray<RailRowView>): ReadonlyArray<RailCategory>` | `rows` in `useList` order (order, then plugin name, then id). A category's `key` is `category.trim().toLowerCase()`; rows with equal keys share one card. `groupRailRows` is pure: a row whose trimmed category is empty is dropped. Cards keep the order of their first row, and `title` is that row's `category`, trimmed. |
| `unplacedRailRows(rows: ReadonlyArray<RailRowView>): ReadonlyArray<RailRowView>` | The rows `groupRailRows` drops: those whose trimmed category is empty |
| `hiddenRailAtom` | `{ categories, rows }` the user hid: `categories` holds `RailCategory.key`s and `rows` holds `railRowKey`s, persisted as JSON under `dia.rail.hiddenParts`, with a `logDebug` on each write. The old key `dia.rail.hidden` is not read. |
| `setRailCategoryHidden(category: RailCategory, hidden: boolean)` | Hides or shows one card |
| `setRailRowHidden(row: RailRowView, hidden: boolean)` | Hides or shows one row |
| `showAllRail()` | Clears both lists |
| `useRailRowShown(row: RailRowView): boolean` | `true` while the rail is on screen, the row's category is not hidden, and the row is not hidden. Its `Atom.family` is keyed on the string `<category key>|<railRowKey>`, not on the view object, which changes identity on each `addEntry`. |
| `revealRailRow(row: RailRowView)` | Unhides the row and its category, then turns the rail on, or shows it over the transcript when it does not fit |
| `railOpenAtom`, `railPeekAtom`, `railShownAtom`, `railLayout`, `useRailLayout`, `toggleRail`, `endRailPeek` | Unchanged |

Removed: `RailCardView`, `railCardKey`, `hiddenRailCardsAtom`, `setRailCardHidden`, `showAllRailCards`, `revealRailCard`, `useRailCardShown`.

### Kernel `src/renderer/src/components/session-rail.tsx`

| Export | Contract |
| --- | --- |
| `RailFact({ label, title?, children })` | One fact line of a rail card: `label` in the label column, `children` on one line; `title` is the full text on hover. A string child ends in an ellipsis at the card edge. An element child is wrapped in `<span className="flex min-w-0 flex-1 items-center gap-2">`; text inside it that should end in an ellipsis carries `truncate`. Render it only from a `RailRow` component. |
| `SessionRail({ paneId, rows })` | The rail for `paneId`: one tray card per category of `groupRailRows(rows)` that is not hidden, holding its rows that are not hidden |
| `RailChecklist({ rows })` | Settings checklist: one checkbox per category, titled as on the card. A category with two or more rows has a checkbox per row (labelled by `name`) under it, disabled while its category is unchecked. A category with one row has no row checkbox: its checkbox is checked while neither the category nor the row is hidden, and setting it sets both. |
| `RailToggle()` | Unchanged |

`RailFact` renders the registry `CardFact` with `label`, `title` and `children`, and takes no `className`. The layout comes from the card's `CardFacts layout="labelled"`, which makes each fact one line (`h-hit-min`, `whitespace-nowrap`). `RailFact` limits the props a plugin can pass, so a change to the registry `CardFact` props does not reach plugins.

One card:

```tsx
<Card
  render={<section aria-labelledby={titleId} />}
  className="pointer-events-auto gap-0 rounded-xl bg-muted p-1 has-[[data-slot=card-facts]:empty]:hidden"
>
  <CardSubject className="rounded-lg bg-card px-3 py-2 inset-ring inset-ring-border">
    <CardName id={titleId}>{category.title}</CardName>
  </CardSubject>
  <CardFacts layout="labelled" className="px-3 py-2">
    {shownRows.map((row) => (
      <PluginBoundary
        key={railRowKey(row)}
        plugin={row.key.plugin}
        at="chat.railRows"
        resetKey={row.component}
        fallback={(error, retry) => (
          <CardFact label={row.name} className="h-auto items-start py-1 *:last:overflow-visible *:last:whitespace-normal">
            <PluginFailed plugin={row.key.plugin} error={error} onRetry={retry} size="card" />
          </CardFact>
        )}
      >
        <row.component paneId={paneId} />
      </PluginBoundary>
    ))}
  </CardFacts>
</Card>
```

- `PluginBoundary` renders no DOM of its own (`plugin-boundary.tsx`, `render`). A row that renders `null` adds nothing to the `<dl>`, so a card whose rows all render `null` has an empty `<dl>`, and `:empty` hides it.
- The `aside` starts with `<h2 className="sr-only">Session details</h2>`; `CardName` renders each card title as an `h3` under it.
- `SessionRail` computes `shownCategories`: categories not hidden that have at least one row not hidden. While `groupRailRows(rows)` is empty, `SessionRail` renders nothing. While it is non-empty and `shownCategories` is empty, the rail shows `All cards hidden` with `Show cards` (`showAllRail`). Otherwise it shows the cards, then `NothingToShow`, which keeps its class `[[data-session-rail]:has([data-slot=card-facts]:not(:empty))_&]:hidden`.

### Row components

Each row is one exported component in the file named in the table. It replaces the card body that file exported, and its JSDoc says to add it to `RailRowsSlot` with `addEntry`. `TokensRow`, `PlanLimitsRow` and `PullRequestsRow` take extra props (`usageAtoms`; `planUsageAtoms` and `refresh`; `atoms` and `panel`), so `dia-cost/renderer.ts` and `dia-pull-requests/renderer.ts` keep wrapping them in a `({ paneId }) => createElement(…)` closure, as they wrap the cards now. `latestTodos` and `TodoItem` stay in `task-list-card.tsx`, because `dia-claude-code/session-tool-options.ts` imports them.

| Category | Plugin, file, row `id`, `order`, `name` | Facts |
| --- | --- | --- |
| Session | `dia-chat`, `context-card.tsx` (`ContextRow`, `CONTEXT_ROW_ID = 'context'`), 10, Context | `Context`: meter (`flex-1`), then `62%` (`title` = exact tokens), then a ghost `icon-sm` button with the lucide `LayersMinus` icon, `aria-label="Compact conversation"` and the tooltip `Compact conversation`, `loading` and showing a `Spinner` while compacting. While another turn runs, the button is `aria-disabled`, with the tooltip `Available when this turn ends`. `Compaction`: the last compaction failure's message, with `role="status"` and `title` = message, red when `failed`. No facts before the first reading while there is no failure. |
| Session | `dia-cost`, `usage-card.tsx` (`TokensRow`), `tokens`, 20, Tokens | `Tokens`: `1,284,301` (`title` = `Main agent loop, all turns`). No facts while 0. |
| Session | `dia-chat`, `background-tasks.tsx` (`BackgroundTasksRow`), `background`, 30, Background tasks | One `Running` fact per task: its `description` (`title` = description). `BackgroundTask` has only `taskId` and `description`, so the label cannot say shell or agent. |
| Tasks | `dia-chat`, `task-list-card.tsx` (`TaskListRow`), `tasks`, 40, Task list | One fact per todo, labelled `Done`, `Now` or `Next` (completed, in_progress, pending), with `title` = content. Done: muted, line-through. Next: muted. |
| Plan limits | `dia-cost`, `plan-limits-card.tsx` (`PlanLimitsRow`), `plan-limits`, 50, Plan limits | One fact per window, labelled `Session`, `Weekly` or `Weekly, <model>`: meter, then `34%`. The reset time goes in `aria-valuetext` and `title`. Then `Read`: `2 min ago`, then an icon refresh button (`Spinner` while refreshing). No facts for `NoPlanLimits`. |
| Pull requests | `dia-pull-requests`, `pull-requests-card.tsx` (`PullRequestsRow`), `pull-requests`, 60, Pull requests | One fact per PR, labelled `#<number>`. The value is a link holding the title, ending in an ellipsis, then the state and checks in muted `xs` text, from a new `factLine(pullRequest): { label, title, detail }` in `summary.ts` beside `cardLines`; `detail` is the muted text `cardLines` returns. Before the PR is read, and after a failed read, `title` is empty and the link holds only `detail`: `owner/repo`, or the error. `title` = the Ctrl+click hint; `aria-label` = `Show <name> in the Pull request panel`, where `name` is `cardLines(pullRequest).name` (`#<number>` before the read, `#<number> <title>` after). A click shows the PR in the Pull request panel; Ctrl/⌘+click or a middle click opens the browser. |

### Composer context warning (`plugins/dia-chat/pane.tsx`, `context-warning.tsx`)

`Pane` calls `useList(RailRowsSlot)` and finds `contextRow`, the row with `railRowKey(row) === CONTEXT_ROW_KEY`, where `CONTEXT_ROW_KEY = 'dia-chat.context'`. The old `CONTEXT_CARD_KEY` was `chat.context` (`pane.tsx:142`), which never matched the key `dia-chat.context` the rail saved for the Context card; the new key uses the plugin's real name, and the `CONTEXT_ROW_ID` JSDoc says so. While `contextRow` exists, `Pane` renders `ContextWarning({ row: contextRow, … })` from `context-warning.tsx`, its own module so it can be tested without the pane, which shows `N% context` while `!useRailRowShown(row)` and the context needs attention; a click calls `revealRailRow(row)`. While the row is not registered, no warning shows. `ChatSessionRail` passes `rows={useList(RailRowsSlot)}`.

### Category report and `rail_categories`

- `plugins/dia-chat/hooks/use-rail-categories-report.ts`: `useRailCategoriesReport`, called at the top of `Chat`, reads `window.dia` and so sits in `hooks/`. It reports `groupRailRows(useList(RailRowsSlot))`, mapped to `RailCategoryReport`, with `callHost('dia-chat', ReportRailCategories, …)`. It reports on mount, whenever the rows change, and again on each `window.dia.plugins.onStatusChanged` event for `dia-chat`, so a reloaded host entry gets the list again. A failure is logged with `Effect.logWarning`. In the same effect, it logs `Effect.logWarning('A rail row names no category and is not shown', { plugin, id })` for each row `unplacedRailRows` returns whose key it has not warned about before, tracked in a `useRef` set. `Chat` is mounted only while a thread or the new-thread page is shown, so the host holds no report before then.
- `plugins/dia-chat/host.ts` (new; `plugin.json` gains `"host": "host.ts"`): holds a `Ref` of the last report. It serves `ReportRailCategories` by replacing the `Ref` and logging the category count with `Effect.logDebug`, and provides `RailCategoriesKey`.
- `plugins/dia-creator/plugin-tools.ts`: a new `makeRailCategoriesTool(railCategories)` returns the `rail_categories` `diaTool`, with input `Schema.Struct({})`, `run` written as `Effect.fn('CreatorTools.railCategories')`, and an `Effect.logDebug` of the count. Its description: `List the session rail's cards, each with its title and rows (plugin, id, name, order), as the dia window last drew them. Read it before adding a rail row, so the row names an existing category.` It returns `No dia window has shown a thread since dia started, so no session rail categories are known.` for `None`, and the report as JSON for `Some`, including `[]`. `plugins/dia-creator/host.ts` registers it with `{ when: isCreatorScope }` inside `ctx.whenProvided([ToolsKey, RailCategoriesKey], ({ tools, chatRailCategories }) => …)`. `rail_categories` reads `ReportedRailCategories.current`.

### `@dia/renderer-plugin` (`src/renderer/src/plugin-api.ts`)

Adds `RailFact`, `RailChecklist`, `groupRailRows`, `railRowKey`, `revealRailRow`, `useRailRowShown` and the `RailRowView` and `RailCategory` types. Keeps `SessionRail`, `RailToggle` and `useRailLayout`. Removes `RailCardChecklist`, `revealRailCard` and `useRailCardShown`. Because exports are removed, `PLUGIN_API_VERSION` goes from 0.0.63 to 0.0.64, together with the `api` field of every `plugin.json`. `PROTOCOL_VERSION` does not change: `ReportRailCategories` is a plugin call, not part of `DiaRpcs`.

## Design Rationale

**No categories slot.** The user chose that a row names its category. Grouping by the name removes a declaration step and the case where two declarations of one id carry different titles. The title comes from the first row in list order, the same rule that orders the cards.

**`RailFact` instead of rows returning `CardFact`.** Six rows render facts. `RailFact` exposes only `label`, `title` and `children`, so plugins depend on the rail's contract and not on the registry `CardFact` props (Information Hiding).

**`name` on `RailRow`.** On the rail, each fact names itself, so a row has no label there. Settings still needs one name per row's checkbox. Neither `id` nor a fact label can serve: a row can render several facts, or none.

**Setters take views, not strings.** `setRailCategoryHidden` takes a `RailCategory` and `setRailRowHidden` a `RailRowView`. Callers then never build keys, and the case-insensitive key stays inside the kernel.

**`groupRailRows` in the kernel, exported.** The rail, the checklist and the reporter use the same grouping, so `rail_categories` reports exactly the cards the user sees.

**`dia-creator` builds and registers the tool.** `CREATOR_LABEL` and the Creator scope test belong to `dia-creator`. `dia-chat` provides a read-only `RailCategoriesKey` and holds no Creator logic.

## Internal Decomposition

- **`lib/session-rail.ts`**: rail state (open, peek, fit, hidden parts) and grouping.
- **`components/session-rail.tsx`**: draws the cards, facts, checklist and toggle.
- **`dia-chat/slots.ts`**: the `RailRow` contract.
- **Row components**: one per plugin concern. Each owns its data and draws its facts.
- **`dia-chat/rail-categories.ts`, `hooks/use-rail-categories-report.ts`, `host.ts`**: the last reported grouping, held on the host.
- **`dia-creator/plugin-tools.ts`**: exposes that grouping to Creator runs.

## Tests

- `session-rail.test.ts`:
  - `groupRailRows`: case folding; title spelling from the first row; card order by first row; a dropped empty or whitespace category; trimmed titles.
  - `hiddenRailAtom` persists under `dia.rail.hiddenParts`, and ignores a value under `dia.rail.hidden`.
  - `revealRailRow` unhides both the row and its category.
  - `unplacedRailRows` returns exactly the dropped rows.
  - `useRailRowShown` is false while the row, or its category, is hidden.
- `session-rail.test.tsx`:
  - Two plugins' rows with `Session`/`session` make one card.
  - A card whose rows all render `null` is hidden.
  - Hidden rows and hidden categories are not drawn.
  - With every row hidden, the rail shows `All cards hidden`; with every row dropped, the rail renders nothing.
  - `RailFact`: a long string value ends in an ellipsis and carries `title`.
  - A throwing row shows `PluginFailed` inside its card.
  - The checklist nests rows under categories and disables a row's checkbox while its category is unchecked.
- Row tests replace the card-body tests in `context-card`, `background-tasks`, `task-list-card`, `usage-card`, `plan-limits-card` and `pull-requests-card`: the facts and labels per state, the Compact states, and the PR click and Ctrl+click.
- `context-warning.test.tsx`: the warning shows while the Context row or its card is hidden, shows nothing while the row is on the rail, and its click unhides both and shows the rail.
- `plugins/dia-chat/host.test.ts`: `current` is `None` before a report, and a `ReportRailCategories` call replaces it with `Some(categories)`.
- `hooks/use-rail-categories-report.test.tsx`: reports the grouped rows on mount, leaving out a row with no category; reports again on a `dia-chat` status change and not on another plugin's.
- `chat.test.tsx`: `Chat` reports the categories while it shows nothing for its view.
- `summary.test.ts`: `factLine` for a PR being read, a failed read, an open PR with checks, and a merged PR.
- `plugins/dia-creator/plugin-tools.test.ts`: `rail_categories` returns the message for `None`, `[]` for `Some([])`, and the report as JSON otherwise.
- `threads-settings.test.tsx`: unchanged; the checklist's behaviour is tested in `session-rail.test.tsx`.
- `host-plugin-imports.test.ts` checks only the files a host entry reaches through relative imports, because dia-chat's renderer files, which vite bundles, import runtime values from `@shared`. `tsconfig.plugin-exports.json` lists `plugins/dia-chat/rail-categories.ts`.

## Docs

- `docs/adr/0109-session-rail-rows-grouped-by-category.md` amends ADR-0061: `RailCardsSlot` is replaced by `RailRowsSlot`, and rows are grouped by category. It states that ADR-0061's bullet "The `chat` plugin owns the session rail's cards …" and the `RailCard` mention in its Consequences are replaced by `RailRowsSlot` and `RailRow`. Add its row to `docs/adr/README.md`, and set 0061's status to "accepted, amended by ADR-0109" both in the front matter of `0061-list-slots.md` and in its index row.
- `.impeccable/design-full.md` › `### Session rail`: rewritten for tray cards, facts and the checklist.
- A "Superseded in part by `docs/designs/session-rail-tray-cards.md`" note at the top of every design doc that names `RailCardsSlot` or the old card API: `session-rail.md`, the `list-slots` design spec (deleted, in git history), `dia-cost.md`, `dia-pull-requests.md`, `plan-limits-card.md`, `plugin-owned-contracts.md` and `right-panel.md` (the files `git grep -lE 'RailCardsSlot|RailCardChecklist|revealRailCard|useRailCardShown|railCardKey|RailCardView|chat\.railCards' docs/designs` returns).
- Settings › Threads › Session details note: `Cards and rows shown beside a thread. A card with nothing to show stays hidden until it has content.`

## Rejected Alternatives

- **A `RailCategoriesSlot` with `{ id, order, title }`** (the issue's first plan): rejected by the user. Declaring a category adds a step, and merging duplicate ids needs a title rule anyway.
- **Full-width list rows**: rejected by the user. Every fact is one line, and a list becomes one fact per item.
- **Mapping the old `dia.rail.hidden` keys**: rejected by the user. The mapping is lossy, and it is code for a one-time effect.

## Refinement Record

**Round 1 — applied**
- *Correctness* (blocker): `ServiceKey.make<T>(name)` → `ServiceKey.make('chatRailCategories', isRailCategories)`; `api.ts:34` requires a guard.
- *Correctness*: key name `chat.railCategories` → `chatRailCategories`, because `whenProvided` passes services under the key name.
- *Derive types from schema*: added `type RailCategoryReport`, and JSDoc on every new export.
- *Correctness*: listed the `@dia/renderer-plugin` adds and removes; the earlier "one name" claim was false.
- *Correctness*: the reporter mount and its staleness. `Chat` returns early and is not mounted on `PageView`; the reporter now renders beside every branch and re-reports on a `dia-chat` status change.
- *Correctness*: the plugin-failure fallback would be clipped by the `h-hit-min` fact; it now uses a `CardFact` with `h-auto`.
- *Correctness*: with every row hidden, the rail showed `Nothing to show yet`; `shownCategories` now drives `All cards hidden`.
- *Correctness*: the PR fact dropped the title; added `factLine` in `summary.ts`.
- *Correctness*: the Compact failure kept `role="status"`; the button kept its accessible name; the fact label was renamed `Compaction`.
- *Correctness*: plan labels kept `Weekly, <model>`; the lost reset text is listed under Scope.
- *Correctness*: `RailFact` does not set the layout, `CardFacts` does; rationale corrected.
- *Law of Demeter*: `Pane` matches `railRowKey(row) === CONTEXT_ROW_KEY`, and `useList(RailRowsSlot)` is stated.
- *Correctness*: the title tie rule now follows `useList` order.
- *Define Errors Out of Existence* (strict): `rows` is `NonEmptyReadonlyArray`; categories are trimmed, and empty ones are dropped with a warning.
- *POLA*: `setRailCategoryHidden` takes a `RailCategory`.
- *Project rules*: removed the `//` comments; added logging to the host handler and the tool; the tool lives in `plugin-tools.ts`; completed the docs list; added Tests; stated each rule once; added the `PROTOCOL_VERSION` note.
- *Accessibility*: card titles are `h3` from `CardName`, stated.

**Round 2 — applied**
- *Correctness* (major): the fallback `dd` kept `overflow-clip` and `whitespace-nowrap`; the fallback now also overrides both (`*:last:overflow-visible *:last:whitespace-normal`).
- *Correctness*: an element child of `RailFact` gets an ellipsis only with `truncate`; stated in the `RailFact` contract.
- *Correctness*: `RAIL_ROWS_AT` was undefined → `at="chat.railRows"`.
- *CQS*: `groupRailRows` is pure; `SessionRail` warns once per dropped row; `hiddenRailAtom` writes log.
- *POLA*: `ContextWarning` renders only while the Context row exists; `useRailRowShown` takes a required row.
- *Minimize Complexity*: `Chat` calls `useRailCategoriesReport`, one mount point.
- *Names as Documentation*: report field `category` → `title`; `RailCategories` → `ReportedRailCategories`.
- *Match existing style*: `NonEmptyReadonlyArray` type import from `effect/Array`, as `pane-workspace.ts:63` does.
- *Accessibility*: an `sr-only` `h2` heads the rail, so card `h3`s skip no level.
- *Testing*: replaced the "if present" `host.test.ts` entry (see round 3).
- *Docs*: exact `git grep` pattern; ADR-0061 status in front matter and index; ADR-0109 names the replaced bullets.

**Round 3 — applied**
- *CQS* (major): the dropped-row warning ran during render with a module-level set. It moved to the reporter's effect, which already runs on each row change, with a `useRef` set. The kernel exports a pure `unplacedRailRows`. This differs from the suggested `useEffect` in `SessionRail`, so the warning has one place, not one per pane.
- *Correctness*: with every row dropped, the rail showed `All cards hidden`; it now renders nothing.
- *Correctness*: stated that the old `chat.context` key never matched the saved `dia-chat.context` key, a fix to an existing bug.
- *Correctness*: stated the closure wiring for rows with extra props, and that `latestTodos`/`TodoItem` stay.
- *Surgical changes*: `isCreatorScope` stays in `host.ts`; its test entry is dropped.
- *Define Errors Out of Existence*: `current` returns `Option`, so "never reported" and "reported empty" differ.
- *Information Hiding*: `RailFact` wraps element children in a flex span; the `CardFact` clip mechanics are no longer part of the contract.
- *Correctness*: named what `hiddenRailAtom` stores, and keyed the `useRailRowShown` family on strings.
- *Correctness*: listed every text the one-line rule truncates.
- *Correctness*: the PR `aria-label` uses `cardLines(...).name`, defined before the read.
- *Testing*: added `factLine`, `RailFact`, `useRailRowShown`, `unplacedRailRows`, the status-change re-report, the `Chat` mount, and the all-dropped case; fixed the list indentation.
- *Docs*: ADR-0061 has one rail bullet plus a Consequences mention; the text now says so.
- *Correctness*: `NothingToShow` keeps its existing arbitrary-variant class.
- *Names as Documentation*: typed `groupRailRows`; added the `rail_categories` description.

**Round 3 — verified rather than changed**
- `Chat` mounts only for `TabView` and `NewThreadView`: `tab-content.tsx:33-45` renders the `main.tab` slot only in those two cases.

## Card actions

Issue #464. A plugin adds menu actions to a session rail card, and `dia-pull-requests` adds `Unlink merged` and `Unlink all` to its card. Builds on ADR-0061 (list slots), ADR-0109 (cards by category) and ADR-0114 (the rail is in `plugins/dia-chat`).

### Scope

- `dia-chat` declares a second rail list, `RailActionsSlot` (`chat.railActions`).
- A card with actions draws an always-visible `⋮` button in its title strip. It opens one menu holding the actions of every plugin that added to that category.
- `dia-pull-requests` adds one entry drawing `Unlink merged` and `Unlink all`. `Unlink all` asks for confirmation; `Unlink merged` does not.
- One call unlinks several URLs at once.

Out of scope: header controls that are not menu items, undo, linking by hand, the `Pull request` panel's `Unlink` button (its behaviour is unchanged).

### Key Data Structures

`plugins/dia-chat/slots.ts`:

```ts
/** What a rail action asks the user before it acts. */
export interface RailConfirmation {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly onConfirm: () => void
}

/** Props of a {@link RailAction}'s component. */
export interface RailActionProps {
  readonly paneId: PaneId
  readonly confirm: (confirmation: RailConfirmation) => void
}

/**
 * Menu items on a session rail card. `category` names the card, matched as `RailRow.category` is.
 * `component` draws one or more `DropdownMenuItem`s; an item that cannot act is `disabled`, not
 * left out. To ask before acting, an item's `onClick` calls `confirm`; the rail draws the dialog
 * and calls `onConfirm` only if the user accepts.
 */
export interface RailAction {
  readonly id: string
  readonly order: number
  readonly category: string
  readonly component: ComponentType<RailActionProps>
}

/** The session rail's card actions. Add one with `addEntry(ctx, RailActionsSlot, action)`. */
export const RailActionsSlot = ListSlot.make<RailAction>('chat.railActions')
```

`plugins/dia-pull-requests/calls.ts`: `UnlinkPullRequest`'s payload changes from `{ runId, url }` to `{ runId, urls: Schema.NonEmptyArray(PullRequestUrl) }`.

### Interface

| Export | Contract |
| --- | --- |
| `SessionRail({ paneId, rows, actions })` | As before, plus: a shown card that takes at least one of `actions` (see Which actions a card shows) draws a `⋮` button named `<title> actions`. |
| `LinkStore.unlink(runId, urls)` | Removes those links of the run in one statement; a URL that is not linked is ignored. |
| `PullRequests.unlink(runId, urls)` | Removes the links and publishes the remaining list once. |
| `PullRequestAtoms.unlink(runId, urls)` | Asks the host; logs a failure instead of rejecting. |
| `PullRequestActions({ runId, atoms, confirm })` | The two menu items for the run. |
| `holdRailPeek()` | Keeps the temporary rail while focus or pointer presses land outside it; returns a function that releases the hold. Call it while a card's menu or dialog is open. |

`urls` is a `NonEmptyReadonlyArray<PullRequestUrl>` in all three.

#### Which actions a card shows

`actions` are in `useList` order (order, then plugin name, then id). A card takes those whose `railCategoryKey(category)` equals its key. An action whose plugin has rows in the category, all of them hidden in Settings, is left out; a plugin with no row in the category keeps its actions. An action whose category matches no shown card is not drawn. Each action is drawn inside its own `PluginBoundary` whose `resetKey` is the action's `component`. Each action but the first is preceded by a `DropdownMenuSeparator` with `first:hidden`, inside the same boundary. A component that throws draws neither items nor separator, and the others still draw.

#### Title strip

The title strip is a row: `CardName`, then, at the right, a `CardAside` whose children (not its `actions`, which show only on hover or focus and mount twice) are a `DropdownMenuTrigger` rendering a `CardAction` with the lucide `EllipsisVertical` icon, named `<title> actions` by `aria-label`, with a tooltip of the same text. It is always visible and reachable with Tab; Enter or Space opens the menu. The menu is `align="end"` with `className="w-auto"`.

#### Menu, dialog and the temporary rail

The menu and the dialog are portals outside the rail. `useEndPeekOnOutsideFocus` would treat focus moving into them as leaving the rail, hide the temporary rail, and unmount the dialog. So the rail records that one of its menus or dialogs is open (`holdRailPeek`, in `session-rail-state.ts`), and while it is held, outside pointer presses and focus do not end the temporary rail. `Escape` in the menu or dialog only closes it. Holds are counted: the temporary rail is held while any hold is unreleased. A card holds while its menu or dialog is open and releases in the effect cleanup. A change in whether the rail fits, or toggling the rail, still removes the rail and drops an open dialog without calling `onConfirm`.

The dialog state is held by the card's actions, keyed by pane, so showing another thread drops an open dialog without running it. The card stores the confirmation with the key and `component` of the action that asked; the rail binds both when it passes `confirm`. The dialog is open only while `actions` still holds an entry with that key and `component`. Otherwise, as after that plugin reloads or unloads, the card drops the confirmation without calling `onConfirm`. The dialog is the registry `AlertDialog` with `Cancel` and `confirmLabel`. `AlertDialogContent` gets `finalFocus` set to a ref on the `⋮` button, so `Cancel` and `Escape` leave focus there. After either item removes the last link, the card hides and focus falls to the document body; this does not end a temporary rail.

#### Pull request actions

| Item | Disabled when | Result |
| --- | --- | --- |
| `Unlink merged` | no link has `read._tag === 'Read'` and `details.state === 'merged'` | unlinks those links |
| `Unlink all` | the run has no linked pull request (another plugin's row can show the card) | asks, then unlinks every link listed when the item was clicked |

The confirmation: title `Unlink 3 pull requests?` (`Unlink 1 pull request?` for one), description `Nothing changes on GitHub. To link one again, ask the agent.`, button `Unlink all`. A pull request the agent links while the dialog is open stays linked.

### Design Rationale

**A second list, not a field on `RailRow`.** An action belongs to a card, and a card is a category, not a row. A plugin can add an action to a card without adding a fact to it.

**The action is a component.** Its `disabled` state depends on the plugin's live data for the pane, which a component reads with hooks, as `RailRow.component` does.

**The rail draws the dialog.** A menu's items unmount when it closes, so an item cannot own a dialog. `confirm` keeps that fact inside the rail: a plugin states what to ask and what to do (Information Hiding).

**One `unlink` taking URLs, not `unlinkAll` and `unlinkMerged`.** The host operation is "remove these links". Which links are merged is what the card shows the user, so the card chooses them, and the dialog's count equals what is removed.

**No kernel change.** `DropdownMenuItem` is already exported by `@dia/renderer-plugin`, and the slot lives in `dia-chat`. `PLUGIN_API_VERSION` and `PROTOCOL_VERSION` do not change.

### Internal Decomposition

- **`dia-chat/slots.ts`**: the `RailAction` contract.
- **`dia-chat/renderer.ts`**: declares `RailActionsSlot`. **`dia-chat/pane.tsx`**: `ChatSessionRail` passes `useList(RailActionsSlot)`.
- **`dia-chat/session-rail-state.ts`**: which actions a card takes, and the peek hold.
- **`dia-chat/session-rail.tsx`**: the `⋮` menu and the confirmation dialog.
- **`dia-pull-requests`**: its two items and the multi-URL unlink.

### Tests

- `session-rail.test.tsx`: no `⋮` without actions; two plugins' actions in one menu in order; an action for another category is not listed; a plugin whose rows are all hidden has no actions; a throwing action leaves the others; `confirm` runs `onConfirm` only on the confirm button, not on `Cancel`; the dialog closes without it when the asking action is removed or replaced; the temporary rail stays while the menu or dialog is open.
- `pull-requests-card.test.tsx`: `Unlink merged` unlinks exactly the merged links and keeps open, draft, closed, reading and failed ones; disabled with none merged; `Unlink all` disabled with no links; `Unlink all` asks with the count and unlinks all on confirm, none on cancel.
- `pull-requests.test.ts`, `store.test.ts`: several links are removed in one change; other runs keep theirs; removed links are absent from a new store over the same database.

### Docs

- A new ADR, `docs/adr/0121-session-rail-card-actions.md`, amending ADR-0109 with `RailActionsSlot` and the rail-drawn confirmation, added to `docs/adr/README.md`; ADR-0109's status becomes `accepted, amended by ADR-0114 and ADR-0121`.
- A `## Card actions` section added to `docs/designs/session-rail-tray-cards.md`.
- `.impeccable/design-full.md` › `### Session rail`: the `⋮` button, the menu and the dialog.
- `docs/designs/dia-pull-requests.md`: the `unlink` signature and the card actions.

### Rejected Alternatives

- **Text buttons shown on hover**: rejected by the user.
- **Data entries `{ label, useState, run }`**: the rail would call a plugin hook, and each new menu-item feature (icon, variant) would need a new field.
- **An `actions` field on `RailRow`**: a plugin would have to add a row to add an action.

### Refinement Record

**Round 1, applied**
- Correctness: `Unlink all` is disabled with no links; another plugin's row can show the card.
- Correctness: stated `finalFocus`, and where focus goes once the card hides.
- Correctness: removed the `Escape` guard from the peek hold.
- Project rules: added `holdRailPeek` to the Interface table; named the tooltip `CardAction` requires.
- Correctness: separators live inside each boundary, so a throwing action leaves no line; menu is `align="end"`.

**Round 2, applied**
- Correctness (blocker): a stored confirmation is dropped when its action is removed or replaced.
- Correctness: peek holds are counted; a fit change or rail toggle still drops the dialog.
- Correctness: menu is `w-auto`, so long labels do not wrap at the trigger's width.
- Project rules: added ADR-0121.
- Completeness: stated who declares the list and passes `actions`.

**Round 3, applied**
- Project rules: the `⋮` trigger sits in a `CardAside`, as `CardAction` requires.
- Correctness: the `⋮` follows which actions the card takes; either item can empty the card; `resetKey` stated.
- Project rules: `PullRequestActions` takes `runId`; ADR-0109's status names ADR-0121.

**Rejected**: none. **Escalated**: none.
