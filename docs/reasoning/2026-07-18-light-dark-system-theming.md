# Light / dark / system theming

**Date:** 2026-07-18

## Context

dia shipped dark-only: `index.css` held a single `:root` palette. Adding
user-selectable light / dark / system themes touched the CSS palette, the
main-process settings store, IPC, the renderer, and syntax highlighting. A few
choices here are non-obvious and were deliberate.

## Reasoning / Learning

- **Class-based dark mode needs `@custom-variant dark`.** The theme is switched
  by toggling `.dark` on `<html>`; the semantic role vars (`--background`, …) are
  re-pointed in a `.dark {}` block, so token utilities (`bg-background`) flip for
  free. But any `dark:`-prefixed utility still keys off Tailwind v4's default
  `prefers-color-scheme` unless you add `@custom-variant dark (&:is(.dark *))`.
  This matters because the prose bodies use `dark:prose-invert` — without the
  custom variant, prose text wouldn't follow the class toggle.
- **Syntax token colours come from Shiki's github-light and github-dark themes
  (ADR-0095).** `dia-highlight` tokenizes with both themes and `defaultColor:
  false`, so each token's inline style holds `--shiki-light` and `--shiki-dark`
  and no `color`. `index.css` sets `color: var(--shiki-light)` on
  `.dia-code [data-token]` and `var(--shiki-dark)` under `.dark`, so a theme
  switch recolours code without tokenizing again. Only `--syntax-fg` (plain code
  text), `--syntax-addition` and `--syntax-deletion` (diff line backgrounds) remain
  as dia-owned role vars in the `:root`/`.dark` blocks.
- **The theme is read before the first render.** The renderer keeps the choice in
  `localStorage` (`dia.theme`), and `main.tsx` calls `applyStoredTheme()` before
  the app renders. `index.html` hard-codes `class="dark"` as the default. While the
  key is absent, the `ThemeProvider` asks the Host for the value an earlier
  version stored in `settings.json` and leaves the class untouched until the
  answer arrives, so a light-preference user sees a dark window until then.
- **White-alpha literals don't survive a theme flip.** The code-block inline-code
  background, line-number border, and scrollbar thumb were `oklch(1 0 0 / …)`
  (white tints, fine on dark). They're now
  `color-mix(in oklch, var(--foreground) N%, transparent)` so they tint with the foreground
  colour and read correctly in both modes.

## Implication

When adding a themed asset that ships its own colours (a third-party widget's
CSS), prefer mapping it onto `--*` role vars that live in the `:root`/`.dark`
blocks over importing a mode-specific stylesheet you can't scope. Code is the
exception: its colours are the two Shiki themes' values, carried per token as
CSS variables and chosen by the `.dark` class.
