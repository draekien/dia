# Adopt draekien/design-system tokens as dia's theme

dia's renderer theme (`src/renderer/src/index.css`) changes from its own "Control Room" palette and Geist to the tokens of `draekien/design-system` (https://design-system.wpei.me/playground/tokens). The design-system components already in `src/renderer/src/components` (#231, #233) use these tokens; after this change the rest of dia does too. The session rail redesign that builds on them is issue #411.

## Scope

1. Install the `tokens` registry item: `pnpm dlx shadcn@latest add draekien/design-system/tokens`. It adds `@fontsource-variable/mona-sans`, imports `@fontsource-variable/mona-sans/wdth.css`, and writes the light and dark colour variables and the radius, spacing, type, shadow, motion, z-index and container tokens. If the CLI cannot resolve the `draekien/design-system` namespace (`components.json` has no `registries` key), use the item's full GitHub URL form instead.
2. Clean up `index.css` after the install so each variable has one definition (see "`index.css` after the change"). The CLI does not delete dia's old variables or the old `--color-*: var(--ink)` alias lines, and it may write theme entries next to dia's existing ones. Delete the comments at `index.css:13-15`, `55` and `100-102`, which describe the Control Room palette and the alias block that no longer exist.
3. Run `pnpm remove @fontsource-variable/geist` and delete `@import '@fontsource-variable/geist'`. Keep `@fontsource-variable/geist-mono`.
4. Rename dia's colour roles to the design system's shadcn names everywhere and delete the old variables (see "Variable map").
5. Update `PREVIEW_TOKENS` in `plugins/dia-html-preview/document.ts` to the new values; the `--dia-*` names stay.
6. Retune the pre-mount title-bar glyph colours in `src/main/index.ts:137` (`'#ededef'` / `'#3b3f45'`) to the new `--foreground`: `'#fafafa'` dark, `'#0a0a0a'` light.
7. Write ADR-0107 and add it to `docs/adr/README.md`. It supersedes nothing, relates to ADR-0005 and ADR-0017 (title-bar overlay colour), and records that Geist Mono is kept.
8. Update the docs that would otherwise be wrong:
   - `DESIGN.md`, `.impeccable/design.json` and `.impeccable/design-full.md`: colours, typography, and the indigo and cool-neutral rules.
   - Rewrite `docs/reasoning/2026-11-01-color-mix-theme-tokens.md` and its `docs/REASONING.md` row. Retitle it to the finding that still holds: an `@theme inline` name such as `--color-muted-foreground` is not a runtime variable, and an OKLCH blend from a near-grey changes hue. Drop the claim that `var(--muted-foreground)` is undefined, because `--muted-foreground` is now a `:root` variable; use `--muted-foreground` in its examples and re-derive its hue numbers from the new values (light `oklch(0.49 0.012 286)`, dark `oklch(0.705 0.015 286.067)`), using the theme the existing example computes. Update `docs/designs/context-donut.md:13-19` to match.
   - The `--ink` and Geist references in `docs/reasoning/2026-07-19-titlebar-overlay-color4-parse.md`, `2026-07-18-light-dark-system-theming.md` and `2026-07-18-self-hosted-fonts-via-css-import.md`, and in `docs/designs/dia-highlight.md`.
   - Every other `docs/designs/*` file and the ADR bodies (`0005`, `0017`) are dated records and are left as written; only `context-donut.md` and `dia-highlight.md` change, because they describe live behaviour.
9. Record a `docs/reasoning/` entry if the CLI's `index.css` output differs from the assumptions in step 2.

Out of scope: the session rail (#411); re-pulling design-system components (the diffs are doc text, `gap-2` vs `gap-related`, `preview-card` popup styling, and `list.tsx`'s dia-only `ListRowAction`); retuning `--pulse-*`, `--chart-*`, `--syntax-*`.

## Variable map

| Old (deleted) | New | Utilities rewritten |
| --- | --- | --- |
| `--ink` | `--foreground` | `text-ink` → `text-foreground` |
| `--ink-muted` | `--muted-foreground` | `text-ink-muted` → `text-muted-foreground`, `hover:decoration-ink-muted` → `hover:decoration-muted-foreground` |
| `--surface` | `--card` | `bg-surface` → `bg-card` |
| `--error` | `--destructive` (value also changes: light `oklch(0.52 0.2 25)` → `oklch(0.577 0.245 27.325)`, dark `oklch(0.58 0.19 25)` → `oklch(0.704 0.191 22.216)`) | `text-error` → `text-destructive`, `bg-error/12` → `bg-destructive/12`, `aria-invalid:border-error` → `aria-invalid:border-destructive` |
| `--primary-ink` | `--primary-foreground` | none used |

The `--color-*` mirrors of these (`--color-ink`, `--color-ink-muted`, `--color-surface`, `--color-error`, `--color-primary-ink`) are deleted with them.

Utility check, run over `src` and `plugins` (`.ts`, `.tsx`, `.css`). The rewrite itself is one `perl -pi` substitution per Variable map row over the files this pattern lists (`$1$2-<new name>`); the pattern is then the check that nothing remains. The `ink-muted` row, for example (the lookahead stops `ink` matching inside `ink-muted`, so rows run in any order):

```sh
perl -pi -e 's/(?<=[\s\x27"`:.])((?:[a-z-]+:)*)(text|bg|border|ring|fill|stroke|outline|decoration|divide|from|to|via|placeholder|caret|accent)-ink-muted(?=[\/\s\x27"`]|$)/$1$2-muted-foreground/g' $(rg -lP -- '-ink-muted\b' src plugins -g '*.ts' -g '*.tsx' -g '*.css')
```

The check pattern:

```
(?<=[\s'"`:.])((?:[a-z-]+:)*)(text|bg|border|ring|fill|stroke|outline|decoration|divide|from|to|via|placeholder|caret|accent)-(ink-muted|ink|surface|error|primary-ink)(?=[/\s'"`]|$)
```

The `.` in the lookbehind catches CSS selectors such as `'… .text-error'` in `plugins/dia-worktrees/settings-page.test.tsx:453`. It does not touch `ts-expect-error`, `questionnaire-error` or `--dia-ink`.

Variable references are rewritten by name: `var(--ink…)` in `plugins/dia-chat/meter-color.ts`, `context-card.tsx`, `context-meter.test.ts`; `readToken('--ink')` → `readToken('--foreground')` in `src/renderer/src/components/theme-provider.tsx:43`; and the `index.css` base, scrollbar and code-surface rules.

## Roles whose value changes

These names stay but take the design system's value, so every utility that uses them looks different:

| Role | dia before | After |
| --- | --- | --- |
| `--color-muted` | `var(--surface)`, the card colour | a grey fill (light `oklch(0.967 0.001 286.375)`, dark `oklch(0.274 0.006 286.033)`) |
| `--secondary`, `--accent` | cool grey-blue `oklch(0.93 0.008 255)` / `oklch(0.4 0.02 250)` | the same grey fill as `--muted` |
| `--primary` | indigo `oklch(0.52 0.18 265)`, light text on it | orange `oklch(0.6895 0.181 45.98)`, dark text on it |
| `--ring` | indigo | orange |
| `--input` | `var(--border)` | its own value; dark is translucent white `oklch(1 0 0 / 15%)` (15 `border-input` / `bg-input` sites, including `dark:bg-input/30` in select, checkbox, input, questionnaire) |
| `--border` (dark) | opaque `oklch(0.32 0.012 255)` | translucent `oklch(1 0 0 / 10%)`; the scrollbar thumb and its `color-mix` hover become translucent, and `PREVIEW_TOKENS.dark.border` becomes that string |

Sites most affected, for the user's review: `bg-muted/40` request panels (`plugins/dia-chat/permission-request-card.tsx:139`, `plugins/dia-chat/plan-review-card.tsx:21`, `plugins/dia-chat/clarifying-question-card.tsx:173`), `hover:bg-muted` rows (`plugins/dia-checkpoints/changes-panel.tsx:280`, `plugins/dia-pull-requests/pull-requests-card.tsx:48`, `plugins/dia-chat/subagent-card.tsx:60`), the message bubble (`src/renderer/src/components/ui/bubble.tsx:25,27`), `table.tsx`, `bg-secondary` in `src/renderer/src/components/plugin-failed.tsx:67`, every primary button, the dark-mode scrollbar, and `text-primary` used as text.

Orange `text-primary` on the light `--background` measures 2.84:1 (below 4.5:1 for text and 3:1 for UI); on dark it is 6.70:1, and `--primary-foreground` on `--primary` is 6.66:1. The design system uses `--primary` only as a fill; dia's shadcn primitives also use it as a text colour. dia therefore adds `--primary-text` (light `oklch(0.55 0.18 38)`, 5.07:1 on `--background`; dark `oklch(0.6895 0.181 45.98)`, 6.70:1) and `--color-primary-text`, and the four sites use `text-primary-text`: `src/renderer/src/components/ui/button.tsx` (`link` variant), `plugins/dia-status-bar/update-entry.tsx`, `src/renderer/src/components/ui/empty.tsx` and `src/renderer/src/components/ui/item.tsx` (`hover:text-primary-text`). The same token is proposed upstream as `accent.700` and a `primary-text` semantic role.

The `.typeset :not(pre) > code` and `pre` overrides in `index.css` stay: inline code and `pre` still need a tint distinct from the message bubble and the gutter. Their reason (1) in the comment at `index.css:303-308` names `--surface`, so it is reworded to "typeset maps inline code and `pre` onto `--color-muted`, the same colour as the message bubble (`bubble.tsx:25,27` use `bg-secondary` and `bg-muted`)".

## `index.css` after the change

Each variable has one definition.

- The registry owns: every colour variable it defines in `:root` and `.dark`; `--radius`, `--avatar-overlap`, `--meter-value-min`, `--preview-card-enter-scale`, `--status-media-ring`, `--card-aside-max`, `--card-media-height`, `--card-media-width`; and in `@theme inline`, `--font-sans` and the radius, spacing, text, shadow, motion, z-index and container tokens.
- dia keeps only: `--pulse-amber|red|green`, `--chart-1..5`, `--syntax-*`, `--titlebar-controls-inset` in `:root` and `.dark`; and in `@theme inline`, `--font-mono` (Geist Mono), `--color-pulse-*`, `--color-chart-*`, `--radius-card`, `--radius-floor`, and the sidebar roles re-pointed to design-system variables:

  | Sidebar role | Now |
  | --- | --- |
  | `--color-sidebar` | `var(--card)` |
  | `--color-sidebar-foreground` | `var(--foreground)` |
  | `--color-sidebar-primary` / `-foreground` | `var(--primary)` / `var(--primary-foreground)` |
  | `--color-sidebar-accent` / `-foreground` | `var(--accent)` / `var(--accent-foreground)` |
  | `--color-sidebar-border` / `-ring` | `var(--border)` / `var(--ring)` |

- The theme block stays `@theme inline`. If the CLI wrote a plain `@theme`, its entries move into the existing `@theme inline` block.
- `body { color: var(--foreground) }`.
- `:root {` and `.dark {` each stay a single block starting on its own line, which `document.test.ts`'s `cssBlock` relies on.

## Preview tokens

`PREVIEW_TOKENS.light|dark` take the new values. The keys `ink`, `ink-muted` and `surface` stay because they are the `html_preview` contract (`plugins/dia-html-preview/input.ts:21`); they are the only place the old names remain.

| Preview key | Value from `index.css` |
| --- | --- |
| `background` | `--background` |
| `surface` | `--card` |
| `ink` | `--foreground` |
| `ink-muted` | `--muted-foreground` |
| `border` | `--border` |
| `primary` | `--primary` |
| `chart-N` | `--chart-N` (unchanged) |

`document.test.ts`'s "match the %s values in index.css" test looks each key up through a `PREVIEW_SOURCE_VARIABLE` map holding this table, instead of `--${name}`, and asserts equality for `:root` and `.dark`.

## Checks

| Success criterion | Proven by |
| --- | --- |
| Body font is Mona Sans | `verify-in-app`: `getComputedStyle(document.body).fontFamily` starts with `"Mona Sans Variable"` |
| Colours are the registry's | `verify-in-app`: on `:root`, `--foreground` `oklch(0.145 0 0)`, `--background` `oklch(0.985 0 0)`, `--card` `oklch(1 0 0)`, `--border` `oklch(0.925 0.003 286)`; with `.dark`, `oklch(0.985 0 0)`, `oklch(0.141 0.005 285.823)`, `oklch(0.21 0.006 285.885)`, `oklch(1 0 0 / 10%)` |
| No old names remain | both commands in the block below print nothing |
| Preview tokens match the theme | `document.test.ts` (above) passes |
| Build is green | `pnpm typecheck` (judged by exit code; it exits 1 on Effect warnings), `pnpm test`, `pnpm lint` exit 0 |
| Screens readable | user review in the dev build, in both themes: a thread with transcript and rail, the sidebar, Settings, the new-thread page, a dialog, and the muted-heavy surfaces listed under "Roles whose value changes"; screenshots in the PR |

```sh
rg -nP '(?<=[\s\x27"`:.])((?:[a-z-]+:)*)(text|bg|border|ring|fill|stroke|outline|decoration|divide|from|to|via|placeholder|caret|accent)-(ink-muted|ink|surface|error|primary-ink)(?=[/\s\x27"`]|$)' src plugins -g '*.ts' -g '*.tsx' -g '*.css'
rg -nP -- '--(color-)?(ink-muted|ink|surface|error|primary-ink)\b' src plugins
```

No logging is added. The runtime code changes (`theme-provider.tsx`, `meter-color.ts`, `context-card.tsx`, `src/main/index.ts`) are string renames inside existing logged paths.

The PR is raised through `raise-pr` with the title `feat(renderer): adopt draekien/design-system tokens as the theme`. Implementation invokes `testing-principles` before the `document.test.ts` and `settings-page.test.tsx` edits, and `impeccable` and `shadcn` per `src/renderer/CLAUDE.md`.

## Decisions

| Decision | Why |
| --- | --- |
| Install the token item wholesale, not mapped onto dia's palette | The user chose to use the design system as dia's theme. |
| Rename to shadcn names rather than alias | One colour vocabulary, the design system's; an alias pair lets new code pick either. |
| Keep `--dia-*` preview names | They are an agent-facing contract in the `html_preview` tool description; previews already written keep working. |
| Keep pulse, chart, syntax, Geist Mono | The design system has no status, chart, syntax or monospace tokens. |
| Components not re-pulled | `list.tsx` re-pull would delete `ListRowAction`, which five settings pages use; the other diffs change nothing visible. |

## Refinement record

| Round | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| 1 | `readToken('--ink')` in `theme-provider.tsx:43` missed; main-process fallback glyph hex tuned to old ink | blocker | Applied: added to the rename list; Scope step 6 retunes the hex. |
| 1 | `.text-error` selector in `settings-page.test.tsx:453` missed by the lookbehind | blocker | Applied: `.` added to the lookbehind. |
| 1 | `grep -E` cannot run lookaround | blocker | Applied: checks use `rg -nP`. |
| 1 | `document.test.ts` looks up `--${key}`, so `ink`/`surface` keys fail | blocker | Applied: `PREVIEW_SOURCE_VARIABLE` map. |
| 1 | `--muted`, `--secondary`, `--accent`, `--primary` change meaning unanalysed; typeset comment becomes false | major | Applied: "Roles whose value changes" section. |
| 1 | Stale reasoning entries, design docs, `.impeccable` sidecars | major | Applied: Scope step 8. |
| 1 | Kept-roles list overlapped registry-owned variables | major | Applied: ownership split in "`index.css` after the change". |
| 1 | CLI does not delete old vars; namespace resolution unverified | major | Applied: Scope steps 1–2. |
| 1 | Check values unnamed; typecheck exit code | minor | Applied. |
| 1 | `ink`/`surface` preview keys contradict one vocabulary | minor | Applied: stated as the sole exception. |
| 1 | ADR relations | minor | Applied: Scope step 7. |
| 2 | Second `rg` check claimed `--dia-*` output; `\|` escapes break pasting | minor | Applied: fenced block, prints nothing. |
| 2 | Rewrite regex had no replacement step | minor | Applied: `perl -pi` per map row. |
| 2 | Reasoning entry's title and table row become false, not just its advice; `context-donut.md:19` too | major | Applied: Scope step 8 rewrite. |
| 2 | Docs rule incomplete (eight `docs/designs` files, ADR-0017) | minor | Applied: dated-records rule. |
| 2 | `raise-pr` and PR title missing | minor | Applied. |
| 2 | `--input`, dark `--border` and `--destructive` value changes omitted | minor | Applied: rows added. |
| 2 | Orange `text-primary` on light background fails contrast (measured 2.84:1) | major | Escalated, then settled by the user during in-app review: add `--primary-text` (light `oklch(0.55 0.18 38)`, dark `oklch(0.6895 0.181 45.98)`) and use it at the four sites; file the token upstream. |
| 2 | Record a reasoning entry if the CLI output differs | minor | Applied: Scope step 9. |
| 2 | `#231`, `#233`, `#411` unverified | minor | Rejected: #411 was filed this session; #231 and #233 are commits `b686bfc9` and `2517c2d0`, which added the components. |
| 3 | Control Room comments in `index.css:13-15,55,100-102` not covered | minor | Applied: step 2. |
| 3 | Code background now equals the bubble colour, not "close to" it | minor | Applied. |
| 3 | Hue numbers given for light only | minor | Applied: both themes. |
| 3 | Bare filenames in site lists | minor | Applied: repo paths. |
| 3 | No concrete `perl` command | minor | Applied: example for the `ink-muted` row. |
