# An `@theme inline` name is not a runtime variable, and an OKLCH blend from a near-grey changes hue

**Date:** 2026-11-01, updated 2026-12-19 for ADR-0107

## Context

The context donut (#86) builds its colour as a CSS `color-mix()` of theme tokens, so the blend follows the light and dark themes. The first version used `var(--muted-foreground)` as the neutral end and blended every stage `in oklch`. Unit tests passed, because they compare strings.

## Reasoning / Learning

Resolving each colour in the running app (dark theme) with `getComputedStyle(element).color` showed two faults. The measurements below were taken before ADR-0107, when `:root` defined `--ink-muted` (hue 255) and no `--muted-foreground`:

| Expression | Resolved | Problem |
| --- | --- | --- |
| `var(--muted-foreground)` | `oklch(0.94 0.005 255)` | That is the foreground colour. The variable is undefined, so `color` falls back to the inherited value. |
| `color-mix(in oklch, var(--pulse-amber) 48%, var(--ink-muted))` | `oklch(0.6928 0.0846 339)` | Hue 339 is pink. |
| `color-mix(in oklab, var(--pulse-amber) 48%, var(--ink-muted))` | `oklab(0.6928 0.0242 0.0646)` | Hue about 70, a muted amber. |
| `color-mix(in oklch, var(--pulse-red) 60%, var(--pulse-amber))` | `oklch(0.672 0.196 43)` | Correct. |

- Tailwind v4 inlines `@theme inline` values into utilities and does not emit them as CSS variables, so only the `:root`/`.dark` variables exist at runtime. In 2026-11, `--color-muted-foreground` was an `@theme inline` alias of `--ink-muted` and no `--muted-foreground` variable existed. Since ADR-0107, the design-system tokens define `--muted-foreground` in `:root` and `.dark`, so `var(--muted-foreground)` resolves; `var(--color-muted-foreground)` still does not.
- OKLCH interpolates hue along the shorter arc. A near-grey still has a hue: `--muted-foreground` is hue 286 (light `oklch(0.49 0.012 286)`, dark `oklch(0.705 0.015 286.067)`). From amber (hue 70) the shorter arc to 286 runs down through 0, so an OKLCH blend passes through pink and red hues, as the hue-255 blend above passed through 339. OKLab has no hue angle, so the near-grey end adds almost nothing to the hue.

## Implication

In inline styles and `color-mix()`, reference the `:root` variables (`--muted-foreground`, `--pulse-amber`), never the `--color-*` names from `@theme inline`. Blend from a near-grey in OKLab; blend between two saturated colours in OKLCH. Check a computed colour in the running app, because a string comparison in a unit test cannot detect an undefined variable.
