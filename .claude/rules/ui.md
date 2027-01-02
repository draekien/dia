---
paths:
  - "src/renderer/**"
  - "plugins/**/*.tsx"
  - "plugins/**/renderer.ts"
---

# UI work

## Design context

`PRODUCT.md` (product context) and `DESIGN.md` (design system) at the repo root apply to all UI/UX work. Read both before starting it. `DESIGN.md` holds only the tokens and rules; each component's section (Composer, Right panel, Subagent cards and the rest) is in `.impeccable/design-full.md`. A change to a component's visual rules edits its section there.

## Mandatory skill invocation

These triggers extend the table in the root `CLAUDE.md` and follow its rule.

| Trigger | Required skill |
| --- | --- |
| Any UI/UX work — new components, layout, styling, interaction | `impeccable` |
| Adding, modifying, or composing any shadcn/ui component | `shadcn` |

## Styling

- Use `class-variance-authority` (`cva`) for any component with style variants driven by props or state (e.g. a status/tag union, `variant`/`size` props) — see `plugins/dia-threads/status-indicator.tsx`. Don't hand-roll a lookup object plus template-literal class strings for this. A file installed from the `draekien/design-system` registry is exempt: it stays as the registry wrote it (ADR-0108).
