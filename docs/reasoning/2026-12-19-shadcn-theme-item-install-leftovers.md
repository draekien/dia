# Installing the design system's `tokens` theme item leaves dia's old variables and adds self-referencing `@theme` lines

**Date:** 2026-12-19

## Context

ADR-0107 installs `draekien/design-system`'s `tokens` registry item (`registry:theme`) into `src/renderer/src/index.css` with `pnpm dlx shadcn@latest add draekien/design-system/tokens` (shadcn 4.24.1).

## Reasoning / Learning

The CLI changes only the variables the item names:

| Effect | Example |
| --- | --- |
| Overwrites a variable the item names, in place | `--background: oklch(0.97 0.004 255)` → `oklch(0.985 0 0)` in `:root` |
| Overwrites an existing `@theme inline` mapping of a name the item defines | `--color-foreground: var(--ink)` → `var(--foreground)` |
| Appends new variables at the end of the block | `--card`, `--muted-foreground` at the end of `:root` and `.dark` |
| Leaves variables the item does not name | `--ink`, `--surface`, `--error`, `--color-ink` stay |
| Writes each `light`-only `cssVars` entry into `@theme inline` as a reference to itself | `--avatar-overlap: var(--avatar-overlap);` |
| Writes double quotes and drops the final newline | `@import "@fontsource-variable/mona-sans/wdth.css";` |

A self-reference in `@theme inline` has no effect: Tailwind does not emit `@theme inline` names as runtime variables, and the components read these variables as `var(--avatar-overlap)` from `:root`.

## Implication

After running the install again, delete the self-referencing `@theme inline` lines and any duplicate of a `:root` variable, and check that `index.css` defines each variable once. `plugins/dia-html-preview/document.test.ts` fails if a `PREVIEW_TOKENS` value no longer matches its `index.css` variable.
