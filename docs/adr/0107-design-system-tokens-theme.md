---
status: "accepted"
date: 2026-12-19
decision-makers: William Pei
---

# Use draekien/design-system's tokens as dia's renderer theme

## Context and Problem Statement

dia's renderer drew with its own "Control Room" palette: an indigo primary, cool hue-255 neutrals, the colour names `--ink`, `--ink-muted`, `--surface` and `--error`, and Geist Sans. The components copied from `draekien/design-system` (#231, #233) were drawn with that design system's spacing, type and z-index tokens but with dia's colours, and the session rail redesign (#411) builds on the design system's `Card`. Which theme should dia's renderer use?

## Decision Drivers

* The user wants dia to look like the design system it shares components with.
* One colour vocabulary: a component copied from the registry must not need its colour names translated.
* An `html_preview` document that an agent already wrote must keep matching dia's theme.

## Considered Options

* Install the design system's `tokens` item wholesale and rename dia's colour roles to its names
* Install the item and keep dia's colour names as aliases of the design system's
* Keep dia's palette and map only the design system's missing tokens onto it

## Decision Outcome

Chosen option: "Install the design system's `tokens` item wholesale and rename dia's colour roles to its names", because it is the only option where dia and the registry use the same colour values and the same colour names.

* `pnpm dlx shadcn@latest add draekien/design-system/tokens` installs the light and dark colours (shadcn names: `--foreground`, `--muted-foreground`, `--card`, `--destructive`, `--primary-foreground` and the rest), Mona Sans, and the radius, spacing, type, shadow, motion, z-index and container tokens into `src/renderer/src/index.css`. Running the same command again replaces those variables with the registry's current values.
* `--ink`, `--ink-muted`, `--surface`, `--error` and `--primary-ink` are deleted. Utilities use the design system's names: `text-foreground`, `text-muted-foreground`, `bg-card`, `text-destructive`.
* dia keeps the roles the design system has no equivalent for: `--pulse-amber|red|green` (agent status), `--chart-1..5`, `--syntax-*`, Geist Mono for the mono family, and the sidebar roles, which point at design-system variables.
* `html_preview` keeps its `--dia-ink`, `--dia-ink-muted` and `--dia-surface` names, because agents write HTML against them (`plugins/dia-html-preview/input.ts`); their values are the design system's `--foreground`, `--muted-foreground` and `--card`.

This ADR relates to ADR-0005 (Tailwind CSS and shadcn/ui), which it does not change, and to ADR-0017, whose title-bar overlay now takes its glyph colour from `--foreground`.

### Consequences

* Good, because a component copied from the registry draws with the same colours as on https://design-system.wpei.me.
* Good, because new code has one name for each colour.
* Bad, because the primary colour changes from indigo to orange, and the design system uses orange only as a fill: orange `text-primary` on the light background measured 2.84:1. dia adds `--primary-text` (light `oklch(0.55 0.18 38)`, 5.07:1; dark `oklch(0.6895 0.181 45.98)`, 6.70:1) for orange text and icons until the design system has the same role.
* Bad, because the change touches 69 files, which conflicts with open branches that use the old utility names.

## Pros and Cons of the Options

### Install the item and keep dia's colour names as aliases

* Good, because no usage changes.
* Bad, because each colour has two names, and new code can use either.

### Keep dia's palette and map only the missing tokens

* Good, because nothing in dia looks different.
* Bad, because dia and the design system then differ in colour, which the user does not want.

## More Information

* Spec: the `design-system-tokens` design spec (deleted, in git history).
* The design system's tokens: https://design-system.wpei.me/playground/tokens, registry item `tokens` in `draekien/design-system`'s `registry/registry.json`.
