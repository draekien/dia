# Thread image viewer

Issue: [#414](https://github.com/draekien/dia/issues/414). Scope: module.

## Name and Purpose

`ImageGallery` (`src/renderer/src/components/image-gallery.tsx`, exported from `@dia/renderer-plugin`) is a scope in which every image a component draws joins one ordered list, and clicking any of them opens one shared viewer dialog over that list. `dia-chat` wraps each thread's transcript in one `ImageGallery`, so a thread has one viewer that holds every image the transcript shows.

## Success criteria

| # | Scenario | Expected | Test |
| --- | --- | --- | --- |
| 1 | Thread with 3 images; open the 2nd; press `→` | The 3rd image shows; the dialog stays open | `image-gallery.test.tsx` |
| 2 | Same, press `←` twice | The 1st image shows | `image-gallery.test.tsx` |
| 3 | Click the 1st thumbnail while viewing the 3rd | The 1st image shows | `image-gallery.test.tsx` |
| 4 | Dialog open on image 2 of 3; a 4th image renders | The strip shows 4 thumbnails; image 2 still shows | `image-gallery.test.tsx` |
| 5 | User attached image 1; the agent added image 2 | Thumbnail and header of image 1 read `You`, of image 2 read `Agent` | `attachment-chips.test.tsx` (`MessageView`s inside a gallery) |
| 6 | Click the user's attached image chip in the transcript | The same viewer opens on that image, with the agent's images in the strip | `attachment-chips.test.tsx` |
| 7 | One image path drawn twice (step-section strip and tool-call row) | One thumbnail in the strip | `image-gallery.test.tsx` |
| 8 | A `LocalImage` outside any gallery (File panel) | Clicking it opens its own single-image dialog, as today | `image-gallery.test.tsx` |
| 9 | Viewing image A; A leaves the transcript; A is drawn again | The viewer stays closed | `image-gallery.test.tsx` |
| 10 | Open the viewer from a thumbnail, press `Esc` | The viewer closes and focus returns to the clicked thumbnail | `image-gallery.test.tsx` |
| 11 | Viewing image A; A's element unmounts and an element with the same `src` mounts in one commit, or A fails to load | The viewer stays open on A | `image-gallery.test.tsx` |
| 12 | Press `Esc`, then `→` during the close transition | The viewer stays closed | `image-gallery.test.tsx` |
| 13 | An attachment chip in the gallery unmounts | Its image leaves the strip | `attachment-chips.test.tsx` |
| Z1 | Viewer at fit; press `+` or `=`, or click **Zoom in** | The zoom level reads 1.25 × the previous level, as a percentage of natural size | `zoomable-image.test.tsx`, `image-gallery.test.tsx` |
| Z2 | Zoomed in; press `-` or click **Zoom out** | The zoom level reads the previous level ÷ 1.25, never below fit; **Zoom out** is disabled at fit | `zoomable-image.test.tsx` |
| Z3 | Zoomed in; press `0` or click the zoom level | The image returns to fit | `zoomable-image.test.tsx` |
| Z4 | Ctrl+wheel or pinch over the image | The zoom changes by 1.25 per 100 px of `deltaY`; the image pixel under the pointer stays under it | `zoomable-image.test.tsx` |
| Z5 | Double-click at fit, then double-click again | 100% with the pixel under the pointer kept in place, then fit | `zoomable-image.test.tsx` |
| Z6 | Zoomed past fit; drag, or plain wheel | The image pans, and stops where its edge meets the viewport edge | `zoomable-image.test.tsx` |
| Z7 | Zoomed in; show another image | The new image shows at fit | `image-gallery.test.tsx` |
| Z8 | Zoom in repeatedly | The zoom stops at 800% of natural size (or at fit when fit is larger); **Zoom in** is disabled there | `zoomable-image.test.tsx`, `image-zoom.test.ts` |
| Z9 | The shown image fails to load | No zoom controls show | `image-gallery.test.tsx` |

## Interface

```tsx
/** Props of {@link ImageGallery}. */
export interface ImageGalleryProps { readonly label: string; readonly children: React.ReactNode }

/**
 * A scope whose images share one viewer. Every image drawn inside it through
 * `useGalleryImage` joins the gallery in document order, once per `src`, and
 * opening one shows the viewer over all of them. Renders `children` and the
 * viewer, and adds no DOM element around `children`.
 */
export function ImageGallery({ label, children }: ImageGalleryProps): React.JSX.Element

/**
 * Names who added the images drawn inside it (`You`, `Agent`). The viewer shows
 * `label` on each image's thumbnail and in its header. An image with no
 * enclosing attribution shows none.
 */
export function ImageAttribution({ label, children }: ImageAttributionProps): React.JSX.Element

/** Props of {@link ImageAttribution}. */
export interface ImageAttributionProps { readonly label: string; readonly children: React.ReactNode }

/** An image as the viewer shows it: `src` loads it, `label` names it, `title` is its tooltip (a full path). */
export interface GalleryImage { readonly src: string; readonly label: string; readonly title?: string }

/**
 * Joins `image` to the enclosing gallery for as long as the element that `attach`
 * is attached to stays mounted. Returns `undefined` outside an `ImageGallery`;
 * the caller then shows the image its own way. Otherwise returns `attach`, a
 * ref callback for the element that represents the image in the document (the one the
 * user clicks, when it can be opened), and `open`, which shows the viewer on
 * `image`. `attach` keeps its identity while `image`'s fields and the enclosing
 * attribution are unchanged; pass a `src` with a stable identity (memoise a
 * built data URL).
 */
export function useGalleryImage(image: GalleryImage):
  | { attach: React.RefCallback<HTMLElement>; open: () => void }
  | undefined
```

Callers:

| Caller | Change |
| --- | --- |
| `plugin-api.ts` (renderer) | Exports `ImageGallery`, `ImageAttribution`, `useGalleryImage` and `GalleryImage`. `PLUGIN_API_VERSION` (`src/shared/plugin/manifest.ts`) goes from `0.0.64` to `0.0.65`, with the `api` of all 36 `plugins/*/plugin.json` (ADR-0032). |
| `LocalImage` | Calls `useGalleryImage({ src: localImageUrl(path), label, title: path })`. It calls the hook before its `if (failed)` return. With a result, the button's `ref` is `attach` and its click calls `open`, and it renders no dialog of its own. Without one it keeps its dialog. A failed image renders its "Image no longer at" text with `ref={attach}`, so it stays in the gallery and the list does not depend on which images loaded. |
| `AttachmentChip` | Renders a new `ImageChipTrigger({ label, attachment })` only for a `ContentAttachment`; it memoises the data URL `src` with `useMemo` over the attachment. `ImageChipTrigger` calls `useGalleryImage({ src, label })`: with a result it renders `AttachmentTrigger` with `ref={attach}` and `onClick={open}`, without one the existing `ImagePreview`. The registered element is the trigger, which covers the chip (`absolute inset-0`). Composer and queued chips render outside a gallery and are unchanged. |
| `MessageView` (`dia-chat/pane.tsx`) | Wraps a user or assistant turn in `<ImageAttribution label={isUser ? 'You' : 'Agent'}>`. |
| `Pane` (`dia-chat/pane.tsx`) | Wraps every child of `TranscriptScroller` (the message map, the activity line, setup steps, Retry) in `<ImageGallery label="Images in this thread">`. The composer and queued messages (the scroller's footer prop) and the right panel (File panel) are outside it. |
| `ArchivedTranscript` | Wraps its messages in `<ImageGallery label="Images in this thread">`. |

`MarkdownImage` (dia-markdown), `ToolCallRow` and `ImageStrip` need no change: they draw `LocalImage`. A remote Markdown image is not a `LocalImage` and never joins.

## Viewer

`ImageGallery` always renders `<Dialog open={current !== undefined} onOpenChange={(open) => open || close()}>`, so Base UI runs its close transition and returns focus to the clicked element (criterion 10). The content below mounts inside `DialogContent` while the popup is mounted. It keeps the last defined `current()` in state, updated during render when `current()` changes to another defined entry, and renders from it, so the close transition shows the image that was open; it unmounts with the popup when the transition ends.

- **Header**: `label` (with `title` as tooltip), the attribution when there is one, and the position `2 of 4`.
- **Image**: the current image at fit size, zoomable as **Zoom** states. An image that fails to load shows `Image no longer at <title or label>` in its place, with no zoom controls, and stays in the list.
- **Previous / Next**: icon buttons named `Previous image` and `Next image`, disabled at the first and last image, each with a tooltip of its key drawn by `useFormatForDisplay` from the same constant it registers (`PREVIOUS_IMAGE_HOTKEY = 'ArrowLeft'`, `NEXT_IMAGE_HOTKEY = 'ArrowRight'`). A navigation component inside `DialogContent` registers both with `useHotkey`, so they belong to the dialog's exclusive scope, which suspends the window's other hotkeys (ADR-0097). Navigation takes its index from `current()`; while `current()` is `undefined` (the close transition) both hotkeys and both buttons are disabled, so a key pressed while closing cannot reopen the viewer (criterion 12). The list does not wrap.
- **Strip**: one thumbnail button per image, in gallery order, named `Show <label>` plus `, added by <attribution>` when there is one, with the attribution as visible text. The current thumbnail has `aria-current="true"` and a ring, and is scrolled into view when it changes. Thumbnails load lazily; a failed thumbnail shows an image icon.
- **Arrival**: an image that joins while the viewer is open appears in the strip at its document position; the current image does not change.
- **Removal**: when the current image leaves the gallery (rewind, `/clear`), the viewer closes and forgets it, so the same `src` drawn again later does not reopen it (criterion 9). An image whose element unmounts and remounts within one React commit (a turn's view switching trees, a `LocalImage` changing to its failure text) has not left (criterion 11). A failed transcript image is reachable only through the strip and the arrow keys.

## Zoom

`ViewerImage` renders `ZoomableImage` (`zoomable-image.tsx`, internal to the renderer, not in the plugin API). `ZoomableImage` keys its stateful surface by `src`, so showing another image starts at fit (Z7).

- **View**: `{ scale, x, y }`, where `scale` is the rendered size ÷ the natural size and `x`/`y` is the image centre's offset from the viewport centre in CSS pixels. Fit is the largest scale at which the whole image shows (`object-contain`), so a small image is enlarged. The maximum is `max(8, fit)`.
- **Maths** (`image-zoom.ts`, pure): `fitView`, `maxScale`, `zoomTo(frame, view, scale, point)` (clamps the scale between fit and the maximum and keeps the image point under `point` in place) and `panBy(frame, view, delta)`. Both clamp the offset so the image never leaves a gap on an axis it fills, and stays centred on an axis it does not. The component stores fit as no view at all: any change that ends at or below the fit scale stores fit, so a later resize keeps the image at fit.
- **Measurement**: the viewport size comes from `clientWidth`/`clientHeight`, re-read by a `ResizeObserver`; the natural size from the image's `load` event. Until both are known, and for an image that reports a natural size of 0 (an SVG with no intrinsic size), the image renders `object-contain` with no zoom bar. A resize re-clamps the stored view.
- **Input**: a zoom bar centred at the bottom of the image holds **Zoom out**, the zoom level (a button named `<n>%, fit to window` that returns to fit) and **Zoom in**, each with a tooltip of its key. `+` (alternate `=`), `-` and `0` register with `useHotkey` inside the dialog's scope. A non-passive `wheel` listener zooms on Ctrl+wheel (Chromium reports a trackpad pinch as Ctrl+wheel) by `1.25 ** (-deltaY / 100)` at the pointer, and pans on a plain wheel while zoomed. Pointer capture drives the drag pan, started by the primary button and following only the pointer that started it. The image counts as zoomed when the scale shown is above fit, so a window that grows past the zoomed size disables **Zoom out** and `0`. `←`/`→` still change the image while zoomed.

## Internal Decomposition

- **Gallery store** (`createGalleryStore`) — owns the registrations, each an image, its attribution and its element. `register(entry, element)` returns its unregister function. `images()` returns the entries ordered by their earliest element's document position (`Node.compareDocumentPosition`), one per `src`; for a `src` registered more than once, the first in document order supplies `label`, `title` and attribution. The result is cached until a registration changes. `subscribe` notifies on each change. It holds the requested `src`: `show(src)` ignores a `src` not registered, `close()` clears it, and `current()` returns the entry for it from `images()` (the same object while nothing changes), or `undefined` when it is not there. `images()` returns the same array between changes, as `useSyncExternalStore` requires.
- **Viewer** — `ImageGallery` subscribes to the boolean `current() !== undefined`, which is `false` whatever the registrations while nothing is requested, so a registration with the viewer closed re-renders nothing. The open content subscribes to `images()` and `current()`. When `open` changes, `ImageGallery` runs a passive effect that calls `close()` when `open` is `false` and a `src` is still requested. It runs after the commit's ref cleanups and attaches, so an image remounted within one commit is still registered by then: the unregister notifies and schedules a render, but the boolean reads `true` again when that render runs. A real removal flips the boolean to `false`, which renders `ImageGallery`, and the effect closes.
- **`useGalleryImage`** — reads the store and the nearest `ImageAttribution` from context. Its `attach` is a `useCallback` over `src`, `label`, `title` and the attribution; it registers on attach and returns the unregister function as the React 19 ref cleanup.

Each `open`, navigation and close logs through `Effect.runSync(Effect.logDebug(...))`, as `LocalImage` logs a failed load today (`local-image.tsx`), because the viewer is a React component, not Effect code.

## Design Rationale

**Images join by rendering, not by parsing messages.** The list the issue asks for is "every image in the thread, in transcript order". Deriving it from `PaneMessage`s would mean re-parsing every text part's Markdown to find local images, a second copy of `urlTransformFor`'s rules (`dia-markdown/markdown-images.tsx`) that could disagree with what the transcript draws. Registering each drawn image, ordered by document position, makes the strip match the transcript by construction. React renders the children of a closed `<details>` (`steps-section.tsx`), and `content-visibility: auto` on `TranscriptItem` skips paint, not mounting, so images in collapsed step sections and off-screen turns register too.

**A generic gallery in the renderer, a thread scope in dia-chat.** `LocalImage` lives in `src/renderer` and is used by four plugins. The gallery knows images, order and attribution labels; it knows nothing of threads, users or agents (Strategic Programming). `dia-chat` decides that a thread is a gallery and that its turns are attributed `You` or `Agent`.

**Opting in by scope.** A `LocalImage` outside a gallery keeps its dialog, so the File panel and rendered Markdown files are unchanged without a flag on `LocalImage` (Information Hiding: callers do not pass a mode).

**Current image held by `src`, not index.** An image arriving before the current one shifts indices; holding `src` keeps the current image (criterion 4). `current()` is derived from the list, so a current image that is not in the list cannot be represented (Define Errors Out of Existence).

**External store.** Registrations happen during commit for every image in a long transcript. Keeping them out of React state means a registration re-renders nothing while the viewer is closed, and only the viewer while it is open.

**`src` as the dedupe key.** A sent attachment's `src` is its data URL, so the key can be megabytes long and two identical attachments show once. Accepted: `ImageChipTrigger` memoises the string, so it is built and hashed once per chip mount rather than per render, and two identical images show the same thing.

**Two single-image dialogs remain.** `LocalImage`'s own dialog and `ImagePreview` stay as the fallback outside a gallery, because the File panel and the composer keep their behaviour. If the File panel adopts a gallery later, the `LocalImage` dialog is the one to remove.

## Rejected Alternatives

**A `threadImages(messages)` selector in dia-chat** — rejected: needs a Markdown parse of every text part matching `urlTransformFor`, a duplicate rule set (see above).

**A `gallery` prop on `LocalImage`** — rejected: every caller would have to pass a gallery handle through components that do not otherwise know about it (Law of Demeter).

**Wrapping navigation at the ends** — rejected: the strip shows position; wrapping from the last to the first image hides that the user has reached the end.

## Refinement Record

**Round 1 — applied**
- *Correctness* — `AttachmentChip` would call `useGalleryImage` conditionally; now a separate `ImageChipTrigger` component rendered only for a `ContentAttachment`.
- *Correctness* — attribution had no path into the store; `useGalleryImage` now reads `ImageAttribution` and registers it, first registration in document order wins.
- *Correctness* — an off-screen lazy image may register before it fails; the viewer image and thumbnails now show a failure state.
- *Correctness* — `ref` stability and cleanup stated (`useCallback`, React 19 ref cleanup; React is 19.3.1).
- *Project rule (ADR-0032)* — `plugin-api.ts` export and `PLUGIN_API_VERSION` bump added to the callers.
- *Correctness* — `AttachmentTrigger` (`ui/attachment.tsx`) spreads `...props` into `mergeProps`, so `onClick` passes; the registered element is the full-chip overlay. Whether `useRender` forwards a `ref` prop is checked by criterion 6's test.
- *Define Errors Out of Existence* — `show` ignores unregistered `src`; `current()` derived from `images()`.
- *Correctness* — `Dialog` stays mounted for its close transition and focus return; navigation component inside `DialogContent` owns the hotkeys.
- *Names* — `name` → `label`, `value` → `label`; hotkey constants and `useFormatForDisplay` tooltips (the `hotkeys` design spec (deleted, in git history)).
- *Correctness* — duplicate registrations: first in document order supplies the fields; data-URL keys accepted.
- *Scope* — `ImageGallery` now wraps every `TranscriptScroller` child, not only the message map.

**Round 2 — applied**
- *Correctness (blocker)* — a removed current `src` stayed requested and a later redraw reopened the viewer; a passive effect now closes it, which also tolerates a remount within one commit. Criterion 9 added. (The proposed fix, clearing on `unregister`, was changed: it would close the viewer when a turn's view switches trees and remounts its images.)
- *Correctness* — the close transition rendered empty; content now renders from the last entry while closing.
- *Correctness* — who subscribes for `open` and the snapshot identity rules stated; `onOpenChange(false)` calls `close()`.
- *Define Errors Out of Existence* — contradictory failure policy; a failed `LocalImage` now stays registered, with the hook called before the early return.
- *Project rule* — `ImageAttributionProps` named; hook JSDoc reworded; logging call named.
- *Correctness* — data-URL `src` memoised in `ImageChipTrigger`.
- *Different Layer, Different Abstraction* — the two remaining single-image dialogs justified in Rationale.
- *Unverified → test* — focus return to the clicked element is criterion 10; `useRender` `ref` forwarding is criterion 6.
- *Correctness* — `ref` returns the unregister function as its React 19 cleanup. (Implementation: the narrowed type `(element: HTMLElement) => () => void` did not type-check against `Ref<HTMLButtonElement>`, so the callback is `React.RefCallback<HTMLElement>`. It is named `attach`. `ImageChipTrigger` destructures `{ attach, open }` before passing them, because Biome's `useReactCompiler` rule reports `ref={gallery.attach}` on a component as a ref read during render.)

**Round 3 — applied**
- *Correctness* — the close effect's trigger stated; criterion 11 tests the same-commit remount and the failed-image switch. (Implementation, after `/simplify`: the effect depends on `open` instead of running after every render; `open` is the only input that changes its result.)
- *Correctness* — the last entry shown while closing is held in the open content's state, updated during render.
- *Correctness* — navigation disabled while `current()` is `undefined`, so a key in the close transition cannot reopen; criterion 12.
- *Consistency* — hook JSDoc covers a non-clickable element; the Viewer section says a failed image is reached through the strip.
- *Unverified → test* — `AttachmentTrigger`'s `ref` cleanup through `useRender`/`mergeProps` is checked by criterion 13; the ref callback's parameter type is checked by `pnpm typecheck`.
