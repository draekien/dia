# Design-system components

dia's renderer draws every control the `draekien/design-system` registry ships with the registry's own component file, kept identical to the registry except for the patches listed in **Local patches**.

Closes #413. Follows ADR-0107 (tokens). New ADR-0108 records the component rule.

## Scope

| Registry item | dia file after this change | Action |
| --- | --- | --- |
| `avatar`, `bullet`, `card`, `entity`, `figure`, `meter`, `preview-card`, `relative-time`, `status`, `table` | `src/renderer/src/components/<item>.tsx` (unchanged path) | re-pull |
| `list` | `src/renderer/src/components/list.tsx` | re-pull, then apply the `list.tsx` Local patches |
| `button`, `checkbox`, `switch`, `toast` | `src/renderer/src/components/<item>.tsx` (new path) | install; delete `components/ui/<item>.tsx`; migrate callers |
| `spinner`, `chip` | `src/renderer/src/components/<item>.tsx` | install; `spinner` replaces hand-rolled spinners |
| `cn`, `tokens` | `src/renderer/src/lib/cn.ts`, `index.css` | installed as dependencies of the items; keep dia's current files (see Install procedure) |

Out of scope: stock shadcn components the registry does not ship (`dialog`, `select`, `sidebar`, `command`, `item`, `toggle-group` and the rest), implementing draekien/design-system#142 upstream, and the session rail (#411).

## Install procedure

1. `pnpm dlx shadcn@latest add draekien/design-system/<item> ... --overwrite` for every item in Scope. The CLI writes each file to `src/renderer/src/components/` (the `components` alias), because the registry files live under `components/`.
2. Revert what the CLI changes outside the component files:
   - `git checkout -- package.json pnpm-lock.yaml` and `pnpm install --frozen-lockfile`. The CLI pins the registry's dependency versions, which are older than dia's: `cn` 0.4.0 (dia 0.5.1, which `lib/cn.ts` imports as `cn/config`) and `@base-ui/react` 1.8.0 (dia 1.9.0).
   - `git checkout -- src/renderer/src/index.css`. The tokens are already installed (ADR-0107); a re-run adds self-referencing `@theme inline` lines (`docs/reasoning/2026-12-19-shadcn-theme-item-install-leftovers.md`). If `git diff` shows a token value that differs from the registry, take only that value.
   - The revert also drops the CSS that a component item ships in its `css` field in `registry/registry.json` (`gh api repos/draekien/design-system/contents/registry/registry.json -H "Accept: application/vnd.github.raw"`). For each re-pulled component item with a `css` field, replace that item's rules in `index.css` with the field's content, with `"` changed to `'`. The `tokens` item's `css` field is the exception: its rules stay as ADR-0107 installed them. Of dia's component items, `button` and `card` have a `css` field. `index.css` holds both.
   - `src/renderer/src/lib/cn.ts`: keep dia's file if the CLI's differs only in formatting. Registry files import `@renderer/lib/cn`; the remaining `components/ui/` files keep importing `@renderer/lib/utils`.
   - After the revert, `pnpm typecheck` must pass. If it fails on a missing package, add only that package with `pnpm add`.
3. `pnpm exec biome check --write src/renderer/src/components src/renderer/src/hooks`.
4. Check the result against the registry. For each registry hook in `src/renderer/src/hooks/`, make the same comparison with `registry/hooks/<hook>.ts`, also replacing `"@/hooks/` with `"@renderer/hooks/`. For each item: download `registry/components/<item>.tsx` from `draekien/design-system` with `gh api repos/draekien/design-system/contents/registry/components/<item>.tsx -H "Accept: application/vnd.github.raw"`, replace `"@/components/` with `"@renderer/components/` and `"@/lib/cn"` with `"@renderer/lib/cn"`, format it and dia's file with `pnpm exec biome check --write --linter-enabled=false --stdin-file-path=src/renderer/src/components/<item>.tsx`, and `diff -w` the two. The only differences may be the Local patches; the PR quotes the per-file changed-line counts. For an item with a `css` field, also `diff -w` its rules in `index.css` against that field.

## Local patches

A local patch is a difference from the registry file that dia keeps on purpose. Each is listed here so the next re-pull puts it back.

| File | Patch | Drops out when |
| --- | --- | --- |
| `lib/cn.ts` | the registry's `///` line comment is replaced by a JSDoc on `cn`, which the root `CLAUDE.md` requires on every export | the registry gives `cn` a JSDoc |
| `hooks/use-list.ts` | `siblingAction` and two bindings in `onListKeyDown`: Tab on a `ListRowAction` moves to the next `ListRowAction` of the same row, and Shift+Tab to the previous one, before Tab moves into an open `ListPeek` | draekien/design-system#304 |
| `list.tsx` | `actionClass` shows every action of a row while any one of them has keyboard focus | draekien/design-system#304 |

## Hooks

`List` and `Table` hold no state and handle no keys. The registry hooks in `src/renderer/src/hooks/` (`use-list`, `use-treegrid`, `use-sort` and the hooks they depend on) are installed like components. A `List` whose rows hold a link or an action is wired with `useList`: without it, an action (`tabIndex={-1}`) cannot be reached from the keyboard. Each row is its own component that calls `useListRow`. Plugins import `useListKeyboard` (the registry's `useList`; `useList` is already the slot hook), `useListRow`, `useSelection` and `useSelectionCheckbox` from `@dia/renderer-plugin`.

`index.css` holds the `tokens` variables and its `[data-art]` rules, and the `button` and `card` stylesheets (`registry/styles/`) verbatim before formatting. It does not hold the `--seed`, `data-mood` or `data-harmony` rules (draekien/dia#456).

## Interface

Exports a component file adds to `@dia/renderer-plugin` (`src/renderer/src/plugin-api.ts`), replacing the `components/ui/*` re-exports of the same names:

```ts
export * from './components/button'   // Button, ButtonCount, buttonClass, ButtonProps, ButtonLook, ButtonCountProps
export * from './components/checkbox' // Checkbox, CheckboxProps
export * from './components/switch'   // Switch, SwitchProps (pending)
export * from './components/toast'    // Toast, ToastProvider, useToastManager, ToastProps, ToastType, ToastPosition
export * from './components/spinner'  // Spinner, SpinnerProps
export * from './components/chip'     // Chip, ChipName, ChipMedia, ChipSegment, ChipAction, ChipMore
export * from './components/list'     // adds ListGroup*, ListPeek, and the registry's ListRowAction (`label`, one ghost icon button; a menu trigger renders it through `render`). The explicit `useList` export from './lib/list-slots' keeps that name.
export * from './components/table'    // adds TableValue; useTable gains a selector overload
export { Toaster, toast } from './components/toaster'
```

`buttonClass` stays exported: `plugins/dia-pull-requests/pull-request-panel.tsx` styles a link with it.

A toast with an action (`plugins/dia-threads/background-retirement.ts`, `plugins/dia-worktrees/leftover-toasts.tsx`) leaves `priority` unset. Base UI treats any value other than `'high'` as low (`@base-ui/react/toast/root/ToastRoot.js:421`), which the registry Toast requires for a toast with an action.

`toast` stays the one app-wide toast manager plugins call (`toast.add({ title, description, type, timeout, actionProps })`, `toast.close(id)`). `src/renderer/src/components/toaster.tsx` (dia-owned) creates it and exports `Toaster`, which `main.tsx` mounts around `<App />`:

```tsx
import { Toast as BaseToast } from '@base-ui/react/toast'
import { Toast, ToastProvider } from '@renderer/components/toast'

/** The app-wide toast manager. Call `toast.add({ title, description, type })` to show a toast and `toast.close(id)` to dismiss it, from React or plain code. */
export const toast = BaseToast.createToastManager()

/** Mounts the toast stack for {@link toast} around the app; `main.tsx` renders it once, and a test renders it around the component under test. */
export function Toaster({ children }: { readonly children: React.ReactNode }) {
  return (
    <ToastProvider toastManager={toast}>
      {children}
      <Toast />
    </ToastProvider>
  )
}
```

Removed from `@dia/renderer-plugin`: `buttonVariants`, the `loading` toast type (the registry `ToastType` is `info | success | warning | error`; no caller uses `loading`), and the shadcn toast parts `ToastAction`, `ToastClose`, `ToastContent`, `ToastDescription`, `ToastPortal`, `ToastTitle`, `ToastList`, `ToastViewport`, `createToastManager`. Every caller is in this repo. `Toaster` keeps its name and moves to `components/toaster.tsx`; the plugin tests that render it (`plugins/dia-threads/*.test.tsx`, `plugins/dia-worktrees/*.test.tsx`) keep importing it from `@dia/renderer-plugin`.

Because the plugin context changes, `PLUGIN_API_VERSION` in `src/shared/plugin/manifest.ts` goes from `0.0.62` to `0.0.63`, and every `plugins/*/plugin.json` declares `"api": "0.0.63"`.

## Button migration

Each `<Button>` keeps its meaning under the registry's looks:

| dia `variant` | registry `variant` |
| --- | --- |
| `default` (or none) | `filled` (`color` defaults to `primary`) |
| `secondary` | `filled` with `color="secondary"` |
| `destructive` | `filled` with `color="destructive"` |
| `outline`, `ghost` | same name |
| `link` | `inline` (takes no `size`) |

| dia `size` | height | registry `size` | height |
| --- | --- | --- | --- |
| `xs` | 24 px | `sm` | 24 px |
| `sm` | 32 px | `md` | 32 px |
| `default` (or none) | 36 px | `md` | 32 px |
| `lg` | 40 px | `md` | 32 px |
| `icon-xs` | 24 px | `icon-sm` | 24 px |
| `icon-sm`, `icon` | 32 / 36 px | `icon` | 32 px |
| `icon-lg` | 40 px | `icon` | 32 px |

- An icon size requires `aria-label` in the registry's types; a button without one gets the label its `Tooltip` or `sr-only` text already shows.
- `buttonVariants({ variant, size })` callers (`alert-dialog.tsx`, `questionnaire.tsx`, `plugins/dia-pull-requests/pull-request-panel.tsx`) call `buttonClass({ variant, size })` with the mapped look, and also set `data-slot="button"` and `data-variant`, which the registry requires on an element styled by `buttonClass` so it gets the hover and press layers. That `data-slot="button"` replaces their own `alert-dialog-action`, `alert-dialog-cancel` and `questionnaire-*` slot names, which nothing read. `AlertDialogAction`/`Cancel` and the questionnaire parts type their `variant`/`size` props as `ButtonLook` without `inline` and `hero`, defaulting to `filled` and `md`.
- The shadcn wrappers that render `Button` move onto the registry looks:
  - `ui/attachment.tsx` `AttachmentAction`: renders a ghost `icon-sm` button; its props narrow to `aria-label` (required, which `plugins/dia-chat/attachment-chips.tsx` passes), `className`, `onClick` and `children`.
  - `ui/sidebar.tsx` `SidebarTrigger`: `size="icon"` with `aria-label="Toggle Sidebar"` in place of its `sr-only` span; its props narrow to `className`. Its `size-7` override stays and is listed in the PR. Its one caller, `plugins/dia-layout/layout.tsx:139`, passes no props.
  - `ui/input-group.tsx` `InputGroupButton`: takes `ButtonProps` unchanged and renders a `Button` with `type="button"` and `variant="ghost"` that the caller's props override, so a caller's `variant` and `size` win and the `aria-label` requirement of icon sizes survives; `inputGroupButtonVariants` and its `h-6`/`size-6` classes are removed. Callers move `icon-xs` → `icon-sm`, the Send button `icon-sm` → `icon`, and `variant="default"` (`plugins/dia-chat/pane.tsx`) → `filled`.
  - `ui/questionnaire.tsx`, `ui/alert-dialog.tsx`: `variant`/`size` props typed as `ButtonLook`.
- A button rendered as a trigger (`render={<Button ... />}`: `ui/dialog.tsx`, `plugins/dia-checkout-sync/status-entry.tsx`, `bottom-panel.tsx`, `right-panel.tsx`, `session-rail.tsx`, `tab-header.tsx`) keeps that form: the registry's `ButtonProps` include `render`, and it forbids only rendering a link through it.
- `className` overrides on a `<Button>` that set height, padding, colour or radius are removed where the mapped look already gives the same result; others stay and are listed in the PR.

## Spinner migration

Each `Loader2Icon`/`RefreshCwIcon` with `animate-spin` that shows work in progress becomes `<Spinner />`. A refresh button whose icon spins while refreshing (`plan-limits-card.tsx`, `changes-panel.tsx`) shows `<Spinner />` in place of the icon while busy and the `RefreshCwIcon` otherwise. Where the button itself is the busy action (for example Save while saving), the spinner child is removed and the button sets `loading`: the registry Button then draws a progress bar along its bottom edge, sets `aria-busy` and `aria-disabled` (not the native `disabled`) and ignores presses. It draws no spinner. In `workspace-problems.tsx`, a row's button sets `loading` while its own row is busy and `disabled` while any row is.

## Design Rationale

**Registry file over a dia variant** — a component the registry ships is installed, not adapted. dia's copies drifted (`gap-2` vs `gap-related`, `rounded-floor` vs `rounded-sm`, missing `ListGroup`, `useTable`) because each was edited in place. A file that equals the registry plus a listed patch can be re-pulled with one command and checked with a diff.

**Patches recorded in the spec, not in the file** — dia does not write explanatory comments (root `CLAUDE.md`), so the list of patches lives in this spec and ADR-0108, where the next re-pull reads it.

**One app-wide `toast` manager in a dia module** — plugins raise toasts outside React (`background-retirement.ts`, `report.ts`), so they need a manager object, not a hook. The registry provides the viewport and provider; dia owns the one manager and where it is mounted. Plugins see the same `toast.add` they call today.

**Registry files live in `components/`, not `components/ui/`** — the CLI writes registry items to the `components` alias. ADR-0108 amends ADR-0049: `components/ui/` holds the stock shadcn wrappers, `components/` holds registry files. A registry file is exempt from the `cva` rule in `src/renderer/CLAUDE.md` (the registry Button uses lookup objects); that rule's example becomes `components/status-indicator.tsx` only.

**Design docs follow the components** — `DESIGN.md` and `.impeccable/design-full.md` state the registry Button looks and heights (24 and 32 px), the Toast marks and the Switch; `src/renderer/CLAUDE.md` requires a visual-rule change to edit them.

**Same PR for the Button migration** — chosen by the user. The size mapping changes the height of `default`/`lg`/`icon` buttons from 36–40 px to 32 px; the proof shows each changed screen.

## Success criteria

1. The check in Install step 4 prints differences only for the Local patches.
2. `list.test.tsx`: ArrowDown on a row that holds a nested `List` moves to the next row of the outer list.
3. `git grep -n buttonVariants -- src plugins` prints nothing, and `pnpm typecheck` passes: the registry `ButtonLook` type rejects `link`, `default`, `xs`, `lg`, `icon-xs` and `icon-lg`.
4. `src/renderer/src/components/ui/{button,checkbox,switch,toast}.tsx` do not exist.
5. `git grep -n 'animate-spin' -- src plugins` prints matches only in `components/spinner.tsx`.
6. Plugin files import `Button`, `Spinner` and `toast` from `@dia/renderer-plugin` and `pnpm typecheck` passes. A new test in `src/renderer/src/plugin-api.test.ts` imports `./plugin-api` and asserts that `Button`, `Checkbox`, `Switch`, `Spinner`, `Chip`, `Toaster` and `toast` are defined.
7. `src/renderer/src/components/toaster.test.tsx` renders `<Toaster>` and calls `toast.add({ type: 'error', title, description })` from outside React: the toast shows the title and the description, and `toast.close(id)` removes it. In the app, the same call renders the registry Toast with the error mark (screenshot).
8. `verify-in-app` records, in both themes: clicking Send sends the message; a confirmation dialog's Cancel closes it and its action runs; Settings › Plugins shows each row's `ListRowAction` buttons and a `Spinner` while an action runs; a `Switch` toggles and shows its On/Off words. It records one screenshot of a button from each changed size (`default`, `lg`, `icon`, `icon-lg` before) measuring 32 px.
9. `pnpm typecheck`, `pnpm lint`, `pnpm test` exit 0.
10. ADR-0108 is in `docs/adr/README.md`, and ADR-0049's index row notes it is amended by ADR-0108.

## User journey

No new surface. The user:
1. sends a message from the composer — the Send button is the registry `Button`;
2. archives a thread from the sidebar — the confirmation dialog's actions are registry Buttons, and the result toast is the registry `Toast`;
3. opens Settings › Plugins — each plugin row keeps its `ListRowAction` buttons, and a running action shows `Spinner`;
4. toggles a setting — the control is the registry `Switch`.
Each step behaves as before; the look of each control follows the registry.

## Refinement Record

**Applied (round 1)**
- *Correctness* — plugin tests import `Toaster` from `@dia/renderer-plugin`; `Toaster` stays exported.
- *Correctness* — the registry `focusTargets` is unscoped (`list.tsx:95-98`); the nested-list patch is unconditional.
- *Correctness* — criterion 3's grep matched `<SidebarMenuButton size="lg">` and `<Bullet size="lg">`; replaced by the `buttonVariants` grep plus typecheck.
- *Correctness* — six `render={<Button` uses, not two.
- *Project rules* — `PLUGIN_API_VERSION` must increase on every plugin-context change (`manifest.ts:19-20`); bump to `0.0.63`.
- *Project rules* — ADR-0049 location rule, the `cva` rule's example and the design docs updated.
- *Project rules* — JSDoc on `toast` and `Toaster`; `BaseToast` import stated.
- *Correctness* — `loading` draws no spinner; the spinner child is removed.
- *Correctness* — `buttonClass` callers set `data-slot` and `data-variant`.
- *Correctness* — `useList` and `useTable` already exist; comments corrected.
- *Correctness* — registry Switch shows On/Off words; criterion 7 and the journey reworded.
- *Correctness* — the dependency revert checks typecheck afterwards.

**Applied (round 2)**
- *Correctness* — `attachment.tsx`, `sidebar.tsx`, `input-group.tsx` and `questionnaire.tsx` render `Button` with sizes or variants the registry rejects; each wrapper's migration is listed.
- *Correctness* — dia's `cn` is the npm package `cn` 0.5.1; the CLI would downgrade it to 0.4.0 and `@base-ui/react` to 1.8.0. The revert reason is corrected.
- *Correctness* — the `loading` toast type disappears; listed under Removed. Action toasts keep `priority: 'low'`.
- *Observability* — criterion 1 names `scripts/diff-registry.mjs`; criteria 5–7 name concrete checks; criterion 6 gets a vitest test.
- *Project rules* — ADR-0108 index entry and the ADR-0049 amendment note.
- *Project rules* — registry files import `lib/cn`, `ui/` files keep `lib/utils`.

**Applied (round 3)**
- *Correctness* — no test lists plugin-api exports; criterion 6 adds one to `plugin-api.test.ts`.
- *Project rules* — a new `scripts/diff-registry.mjs` broke the `scripts/` convention (TypeScript, Effect, paired test). Applied in reduced form: the diff check is a command sequence in Install step 4, its output quoted in the PR; no script is added, because only a resync runs it.
- *Correctness* — toast `priority`: Base UI treats unset as low (`ToastRoot.js:421`); wording corrected.
- *Correctness* — `SidebarTrigger` props omit `size` and `aria-label`; `attachment-chips.tsx` passes `aria-label`.
- *Consistency* — step and criterion numbering; criterion 8 names its screenshots; criterion 7 names its test file.

**Rejected**
- *Information Hiding* — export only `Button`, `ButtonCount` and the types, not `buttonClass`. Rejected: `pull-request-panel.tsx` (a plugin) styles a link with `buttonClass`, and the registry documents it as the way to do so.
- *Minimize complexity* — install `Chip` with no caller. Rejected: the user chose to install `Chip` so plugins can use it.
