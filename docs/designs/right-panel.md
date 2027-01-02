# Right panel

> Superseded in part by ADR-0114: the session rail, right panel and bottom panel are in `plugins/dia-chat`, not `src/renderer/src`, and `RailFact` is `FactLine`.

> Superseded in part by `docs/designs/session-rail-tray-cards.md` and ADR-0109: `RailRowsSlot` replaces `RailCardsSlot`, and the rail draws one card per row category.

Issue #137 (part of #72). A region to the right of the transcript in each chat tab, drawn by the chat plugin, that any number of plugins add panels to. The diff viewer (#139) is the first plugin that will add one. The visual rules are in `DESIGN.md` › Components › Right panel.

Decisions confirmed with the user, which replace the issue's where they differ:

| Decision | Choice |
|---|---|
| How plugins add a panel | An entry in the chat plugin's list slot `PanelsSlot` (`chat.panels`), added with `addEntry(ctx, PanelsSlot, panel)`. ADR-0061 covers list slots, so there is no new ADR and no `PLUGIN_API_VERSION` bump. |
| Which tabs a panel applies to | Every chat tab. There is no `applies` hook. |
| Open state, selected panel, width share | Per tab, session only: a renderer atom keyed by pane id. It survives tab switches and plugin reloads; after a restart every tab is closed. |
| Panel toggle | `PanelRight`, `Ctrl+Alt+B` (`⌥ ⌘ B` on macOS), hidden while `PanelsSlot` has no entries |
| Session rail toggle | Changes from `PanelRight` to `GalleryVerticalEnd`; keeps `Ctrl+Shift+B` |
| Session rail cards while the panel is open | They stay over the transcript area. Their fit rule measures the transcript area that remains beside the panel, so they hide on narrow windows and the rail toggle still shows them temporarily. |

## Success criteria

| # | Criterion |
|---|---|
| 1 | With no `PanelsSlot` entry, the header shows no panel toggle. |
| 2 | With the example panel added, the toggle shows with `PanelRight`, `aria-pressed=false`, and the region is closed. |
| 3 | Clicking the toggle or pressing `Ctrl+Alt+B` opens the region beside the transcript with a left border; again closes it. |
| 4 | Opening the panel on tab A leaves tab B closed; switching back to A shows it still open. |
| 5 | Dragging the divider changes the width; tab B keeps its own width; the transcript never goes below 400px unless the pane is under 640px. |
| 6 | With two panels added, the region shows a switcher; selecting one renders that panel's component with the pane id. |
| 7 | Unloading or reloading the example plugin removes its panel; when it was the last one, the toggle hides. |
| 8 | After a restart, every tab's panel is closed. |
| 9 | The session rail toggle shows `GalleryVerticalEnd` and `Ctrl+Shift+B` still works. |

## Modules

### `plugins/dia-chat/slots.ts`

```ts
/** A panel in the right panel region. The region draws the header with `title`; `component` draws the body. */
export interface Panel {
  readonly id: string
  readonly order: number
  readonly title: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

export const PanelsSlot = ListSlot.make<Panel>('chat.panels')
```

The chat plugin declares the list in `renderer.ts`, next to `RailCardsSlot`. A panel's key is `<plugin>.<id>`.

### `src/renderer/src/lib/right-panel.ts` (kernel)

Owns each tab's panel state and whether the visible tab has any panel. Holds no chat knowledge.

| State | Persisted | Meaning |
|---|---|---|
| per pane id: `open` | no | Whether the tab's region is shown. Default closed. |
| per pane id: `selected` | no | The key of the panel the user chose. Unset, or a key whose panel is gone, shows the first panel. |
| per pane id: `share` | no | The region's width as a share of the pane, a number in (0, 1]. Default 1/3. Drawn as a CSS percentage; see Width. |
| `panelsAvailable` | no | Whether the visible tab has any panel; written by `RightPanel`, read by the header toggle. |

`fitRightPanelWidth(width, paneWidth)` clamps a requested width to at least 240px and to at most `paneWidth - 400`, so the transcript keeps 400px; the 240px minimum wins in a pane under 640px.

### `src/renderer/src/components/right-panel.tsx` (kernel UI)

- `RightPanel({ paneId, panels })`, exported through `@dia/renderer-plugin`. It records whether `panels` is empty for the header toggle, and records `false` when it unmounts. While the tab's region is open and `panels` is not empty it renders an `aside` named by the shown panel's title: a 1px left border, no shadow, the stored share as a percentage, at least 240px and at most `calc(100% - 400px)`; a 40px header with the panel title (one panel) or a `Select` switcher labelled `Panel` (two or more), over a hairline divider; the body inside a `PluginBoundary` that scrolls.
- The left edge is a focusable `separator` (`Resize panel`): dragging it left widens the region; `ArrowLeft` and `ArrowRight` step 16px (64px with Shift), `End` widens to the maximum, `Home` or a double-click returns to one third.
- `RightPanelToggle({ paneId })` is kernel UI in `TabHeader`, after the session rail toggle, and is not exported. It renders nothing while `panelsAvailable` is false. It registers `Mod+Alt+B` with `useHotkey` while panels are available (the `hotkeys` design spec (deleted, in git history)).

### Chat plugin

`plugins/dia-chat/pane.tsx` lays the pane out as a flex row: the transcript area (`flex-1`, holding the scroller, composer and session rail) and then `RightPanel` with `useList(PanelsSlot)`. An archived tab shows no region. The scroller measures the transcript area only, so `useRailLayout` decides whether the rail cards fit beside the column in the space the panel leaves.

### Example plugin

`plugins/dia-example` adds one panel, `Example`, whose body names the pane id.

## Rejected

| Option | Why not |
|---|---|
| A kernel `addPanel(ctx, panel)` and a new ADR amending ADR-0031 and ADR-0040 (the issue's plan) | ADR-0061 replaced kernel per-surface lists with list slots owned by the plugin that draws them. A list slot needs no kernel API and no `PLUGIN_API_VERSION` bump. |
| An `applies` hook per panel | No panel needs it yet; every panel applies to every chat tab. |
| Persisting the state per tab across restarts | The user chose session-only state. |

## Width (issue #355)

Replaces the fixed 400px default. Confirmed with the user: the width is a share of the session pane, 1/3 by default; a dragged width keeps its share when the window resizes; below a 640px pane the 240px minimum wins and the transcript area narrows under 400px.

| Situation | Pane width | Region draws | Transcript area |
| --- | --- | --- | --- |
| Never resized | 1800px | 600px (1/3) | 1200px |
| Never resized, window narrowed | 900px | 300px (1/3) | 600px |
| Dragged to 600px in a 1500px pane (share 0.4), then window widened | 2100px | 840px (share 0.4 kept) | 1260px |
| Share 0.6 stored, pane narrowed | 700px | 300px (max: 700 − 400) | 400px |
| Pane below 640px | 560px | 240px (minimum wins) | 320px |

- The width is stored per tab as a **share** of the pane: a number in `(0, 1]`. The default share is `1/3`. The region renders `width: <share × 100>%`, `minWidth: 240px`, `maxWidth: calc(100% - 400px)`. CSS gives `min-width` precedence over `max-width`, so below a 640px pane the region holds 240px and the transcript area goes under 400px.
- A drag fits its live preview with `fitRightPanelWidth`; a key step passes the unfitted `drawn + delta`. `resizeRightPanel` fits the width again (fitting is idempotent). When the fitted width differs from the drawn width by more than 0.5px, it stores `fitted / paneWidth`; otherwise it stores nothing. In a 560px pane the drawn width is pinned at 240px, so `ArrowLeft` stores nothing, and widening the window later does not make the region jump to the 240/560 share.
- `Home` and a double-click on the edge store the default share.
- Keys on the separator: `ArrowLeft` / `ArrowRight` widen / narrow by 16px; with `Shift`, by 64px; `End` widens to the maximum (`paneWidth − 400`, at least 240); `Home` returns to 1/3. `End` stores the share that gives the maximum at the current pane width, and a later pane resize keeps that share, so in a wider pane the region is then below the new maximum.
- The separator reports `aria-valuenow` = the drawn width in px, rounded to an integer, `aria-valuemin` = 240, `aria-valuemax` = `max(240, paneWidth − 400)`.
- The separator's focus line is 3px wide on `focus-visible` (was 2px).
- The `aside` keeps `aria-label={shown.title}`.

### Interface

`src/renderer/src/lib/right-panel.ts`

```ts
/** The narrowest the region draws, in px; it wins over {@link TRANSCRIPT_MIN_WIDTH} in a pane under 640px. */
export const RIGHT_PANEL_MIN_WIDTH = 240
/** The narrowest the transcript area beside the region becomes while the pane is at least 640px wide, in px. */
export const TRANSCRIPT_MIN_WIDTH = 400
/** The share of the pane's width a tab's region takes until the user resizes it. */
export const RIGHT_PANEL_DEFAULT_SHARE = 1 / 3

/** One tab's right panel: whether it is open, the key of the chosen panel, and the share of the pane's width it asks for. */
export interface RightPanelState {
  readonly open: boolean
  readonly selected: string | undefined
  /** A number in (0, 1]; the region draws at this share of the pane, fitted by {@link drawnRightPanelWidth}. */
  readonly share: number
}

/**
 * Sets the width of the tab showing `paneId` to `width` px in a pane `paneWidth` px wide, fitted
 * by {@link fitRightPanelWidth}; stores `fitted / paneWidth`. The tab keeps that share of
 * the pane as the pane resizes. Does nothing when `paneWidth` is not positive, or when the fitted
 * width is within 0.5px of the width the region draws now. Logs `Resized the right panel` with
 * `{ paneId, share }`, or `Ignored a right panel resize without a pane width` with `{ paneId }`;
 * `resetRightPanelWidth` logs `Reset the right panel width`.
 */
export const resizeRightPanel = (paneId: PaneId, width: number, paneWidth: number): void

/** Returns the region of the tab showing `paneId` to {@link RIGHT_PANEL_DEFAULT_SHARE}. */
export const resetRightPanelWidth = (paneId: PaneId): void

/**
 * The width in px to give the region when `width` is asked for in a pane `paneWidth` px wide: no
 * wider than leaves the transcript {@link TRANSCRIPT_MIN_WIDTH}, and at least
 * {@link RIGHT_PANEL_MIN_WIDTH}, which wins in a pane under 640px. (Signature unchanged.)
 */
export const fitRightPanelWidth = (width: number, paneWidth: number): number

/**
 * The width in px the region draws at with `share` in a pane `paneWidth` px wide, unrounded. It
 * mirrors the region's CSS (`width` %, `minWidth`, `maxWidth`), which reads the same constants.
 */
export const drawnRightPanelWidth = (share: number, paneWidth: number): number =>
  fitRightPanelWidth(share * paneWidth, paneWidth)
```

Removed: `RIGHT_PANEL_DEFAULT_WIDTH`, `RightPanelState.width`.

`src/renderer/src/components/right-panel.tsx`

- `RightPanel` (export, props unchanged) renders the `aside` with the style above and passes `share` to `ResizeHandle`.
- `RightPanel` keeps the `aside` element in state through a callback ref (`useState<HTMLElement | null>`), because the `aside` mounts only while the region is open. `RightPanel` passes `share` and the `aside` (as `region`) to `ResizeHandle`. A private `usePaneWidth(region)` hook in `ResizeHandle` observes `region.parentElement` with a `ResizeObserver`, reads its `clientWidth` once in a layout effect and again in each observer callback, and returns 0 while there is no `aside`. `paneWidthOf` is deleted; a drag, a key step and `endDrag` read the pane width `ResizeHandle` last rendered with.
- A private `shareToCssWidth(share)` in `right-panel.tsx` returns `${share * 100}%`. The `aside` style and `endDrag`'s restore both call it.
- `ResizeHandle` (private) derives the drawn width with `drawnRightPanelWidth(share, paneWidth)` for `aria-valuenow` and for the start of each key step.
- Drag: unchanged pointer handling (the drag writes `style.width` in px while it runs). On release, `endDrag` first sets `panel.style.width` back to the percentage React last rendered (the `share` prop the handle rendered with), then calls `resizeRightPanel(paneId, width, paneWidth)` unless the pointer never moved (`active.width === active.startWidth`). React does not rewrite a `style` prop whose value has not changed, so without the restore a drag that stores nothing would leave the px value on the element. When a new share is stored, the prop changes and React writes it. The live preview stays an imperative style write, as at `right-panel.tsx:81`, so a drag does not re-render the panel body on every `pointermove`.
- `usePaneWidth` is private and takes no JSDoc. `drawnRightPanelWidth` and every changed export carry the JSDoc shown above.

### Rationale

**Store a share, not pixels.** The user chose that a dragged width keeps its share of the pane when the window resizes. A share rendered as a CSS percentage follows the pane with no listener, and the default (1/3) is the same kind of value as a dragged width, so there is one render path and no `undefined` "not resized" state.

**`resizeRightPanel` takes pixels and the pane width.** Callers (drag, keys) work in pixels because pointer and key steps are pixels. The conversion to a share and the fitting stay inside the module (Information Hiding). A stored share stays in `(0, 1)` without a clamp (Define Errors Out of Existence): `paneWidth > 0` is checked first; in a pane under 640px every fitted width is 240, equal to the drawn width, so nothing is stored; in a wider pane the fitted width is at most `paneWidth − 400`, so the share is under 1.

**Store only when the drawn width changes.** The minimum is a drawing rule, not a choice by the user. Storing a pinned 240px as a share would carry the narrow pane's ratio into a wide one (Principle of Least Astonishment).

**Derive the drawn width instead of measuring the `aside`.** `drawnRightPanelWidth` mirrors what CSS draws from the share and the pane width. Only the pane width is measured, by one `ResizeObserver`, so `aria-valuenow` and `aria-valuemax` follow window resizes.

**Minimum wins over maximum.** The user chose that the transcript gives way below a 640px pane. CSS resolves `min-width > max-width` in favour of `min-width`, so the region needs no extra branch; `fitRightPanelWidth` already applies `Math.max(MIN, …)` last, matching CSS. t3code makes the same choice (`.repos/t3code/apps/web/src/hooks/usePreviewPanelInlineSize.ts:69-73`).

### Rejected

**`width: number | undefined` with `undefined` = 1/3 (the issue's proposal)** — rejected: the user chose that a dragged width keeps its share too, so a px value would need its own window-resize handling. A share covers both cases with one field.

**Measure the `aside` with a `ResizeObserver` for `aria-valuenow`** — rejected: the `aside`'s drawn width is a function of the pane width and the share, so one observer on the pane replaces a second observer on the `aside`.

**Store the max-clamped request without the minimum** (`min(width, paneWidth − 400) / paneWidth`) — rejected: in a 560px pane that stores 160/560, and the region then draws at 29% of a wide pane after the user pressed "widen". Storing nothing while the drawn width is pinned leaves the user's last real choice in place.

### Documentation updates

- `.impeccable/design-full.md` Width bullet: "One third of the session pane until the user drags the left edge; a dragged width keeps its share of the pane as the window resizes. At least 240px, and never wide enough to leave the transcript area under 400px, except below a 640px pane, where the transcript area narrows instead. The edge is a focusable separator: arrow keys step 16px (64px with Shift), `End` widens to the maximum, `Home` or a double-click returns to one third."
  The old sentence "A narrowing window shrinks the region before the transcript" is removed: with a share, the region and the transcript area both narrow in proportion until a minimum applies.
- JSDoc on every changed export, as in the Interface section, including `useRightPanel` (`lib/right-panel.ts:60`): "closed at the default share until changed".

### Tests

Test plumbing: the tests stub `globalThis.ResizeObserver` with a class that keeps its callback, as `plugins/dia-files/file-panel.test.tsx:147` does. The `Tab` helper defines the pane's `clientWidth` with `configurable: true` and a getter that reads the test's current pane width. A pane resize sets the new value and fires the stored callback inside `act`. The existing tests at `right-panel.test.tsx:8` and `:154-190` use `RIGHT_PANEL_DEFAULT_WIDTH` and are rewritten in share terms. `session-rail.test.tsx:40` and `chat.test.tsx:60` already stub `ResizeObserver`. Whether other tests open the region without a stub is unverified; `pnpm test` shows any that do, and those tests get the same stub.

| Criterion | Test (in `right-panel.test.tsx` / `right-panel.test.ts`) |
| --- | --- |
| Unresized region is 1/3 | `Number.parseFloat(aside.style.width)` is close to 33.333 (`toBeCloseTo`); `aria-valuenow` = 400 in a 1200px pane |
| Dragged share survives a pane resize | drag to 600 in a 1500px pane → share 0.4 → pane resized to 2100px → `aria-valuenow` 840 |
| A drag that returns to its start width | pointerDown at x=800 (region rect stubbed to the drawn width), pointerMove to x=700, pointerMove back to x=800, pointerUp → `aside.style.width` is a percentage, not px |
| A click on the edge with no move | pointerDown and pointerUp at x=800 → `aside.style.width` equals the default percentage and `aria-valuenow` is unchanged |
| Exact share is kept (`right-panel.test.tsx`) | `resizeRightPanel` with the drawn width ± 0.3px leaves the atom's share at exactly `1/3` |
| Pinned pane stores nothing (`right-panel.test.tsx`) | `resizeRightPanel(id, 300, 560)` leaves the share at 1/3 |
| No pane width (`right-panel.test.tsx`) | `resizeRightPanel(id, 300, 0)` leaves the share unchanged |
| Pane resize updates the maximum | pane 1200 → 1800 through the stubbed observer → `aria-valuemax` 1400 |
| A key step in a pinned narrow pane | in a 560px pane `ArrowLeft` → pane resized to 1800px → `aria-valuenow` 600 (still 1/3) |
| `Home`, double-click reset | after `ArrowLeft`, `Home` → `aria-valuenow` back to `paneWidth / 3`; the same after a double-click |
| `End`, Shift+arrow | `End` → `aria-valuenow` = `paneWidth − 400`; Shift+ArrowLeft → +64 |
| `aria-valuemax` | equals `paneWidth − 400`; 240 in a 560px pane |
| Min wins | `drawnRightPanelWidth(1/3, 560) === 240`; `aside.style.minWidth === '240px'` and `maxWidth === 'calc(100% - 400px)'`, both built from the exported constants |

### Refinement record

**Round 1**

Applied
- *Correctness (C1)*: React does not rewrite an unchanged `style` prop, so a drag ending at its start width left the px inline style in place. `endDrag` now sets the percentage itself.
- *Correctness (C2)*: the example 500/1500 is exactly the default 1/3. Changed to 600/1500 = 0.4, which gives 840px.
- *Correctness (C3)*: `(1/3)*100` does not stringify as `33.3333`. The test uses `toBeCloseTo`, and `aria-valuenow` is rounded.
- *Correctness (C4)*: jsdom has no `ResizeObserver`, and `clientWidth` was defined non-configurable. The test plumbing is now stated.
- *Define Errors Out of Existence (C5)*: a pane under 240px gave a share above 1. The share is now clamped to at most 1.
- *Least Astonishment (D1)*: a pinned 240px stored in a narrow pane made the region jump in a wide one. A resize now stores nothing when the drawn width does not change. The reviewer's alternative is listed under Rejected alternatives.
- *Logging (P1)*: `resizeRightPanel`'s log lines are named.
- *Docs (P2)*: the `useRightPanel` JSDoc is updated. Removing the sentence "shrinks the region before the transcript" is explained.
- *JSDoc (P3)*: the spec states which exports carry JSDoc.
- *Duplication (D2)*: "computes exactly" became "mirrors", and a test pins the CSS to the constants.
- *Rejected alternatives (D4)*: the observer alternative is reworded to match the Interface.

Rejected
- *Strategic Programming (D3)*: the reviewer called the 3px focus line, `End`, Shift+arrow and `aria-valuemax` unconfirmed. Rejected: issue #355 §2 lists each one (rows P2 and P3), and the user confirmed §2 as PR 1's scope.

**Round 2**

Applied
- *Correctness (1)*: a pointerDown followed by pointerUp never writes px, so the test could not fail. It now drags out and back.
- *Correctness (2), changed from the proposal*: `endDrag` used the share before the drag. It now restores the percentage React last rendered, then stores, and React writes any new share.
- *Correctness (3)*: `getBoundingClientRect` snaps to fractions of a pixel. A release with no move is now ignored, and widths compare with a 0.5px tolerance.
- *Clarity (4)*: the drag fits the preview, a key step passes the unfitted width, and `resizeRightPanel` fits both.
- *Test feasibility (5)*: which tests open the region without a `ResizeObserver` stub is unverified, and `pnpm test` will find them.
- *Least Astonishment*: what `End` stores, and how that share behaves after a pane resize, is now stated.

Rejected
- *Correctness (2), the proposed form*: holding the drag width in React state. Rejected: every `pointermove` would re-render the `aside` and the plugin's panel body. The direct style write at `right-panel.tsx:81` exists to avoid that.

**Round 3**

Applied
- *Project rules (1)*: `docs/designs/right-panel.md` states the 400px model. Its lines are listed under Documentation updates.
- *Consistency (2)*: the Interface now states the 0.5px tolerance too.
- *Correctness (3), changed from the proposal*: the `aside` is held through a callback ref, because it mounts only while open, and a `ref` object would not re-run the hook's effect. `ResizeHandle` gets `paneWidth` as a prop, and `paneWidthOf` is deleted.
- *Duplication (4), changed from the proposal*: `shareToCssWidth` is private to `right-panel.tsx`, not exported, because both of its callers are in that file.
- *Tests (5, 6)*: the exact-share, clamp, zero-pane, double-click and observer rows are added.
- *JSDoc (8)*: the `RIGHT_PANEL_MIN_WIDTH` and `fitRightPanelWidth` JSDoc now state that the minimum wins.

Rejected
- *Project rules (7)*: naming the required skills in the spec. Rejected: `CLAUDE.md` and `implement-task` already decide when skills are invoked, and a design spec does not restate them.

**Implementation**

- *C5 revisited*: the `min(1, …)` clamp was removed. No write can reach a share of 1 or more: in a pane under 640px the fitted width equals the drawn 240px and nothing is stored, and in a wider pane the fitted width is at most `paneWidth − 400`. The pinned-pane test covers the first case.
