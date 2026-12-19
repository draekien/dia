---
status: "accepted"
date: 2026-12-19
decision-makers: William Pei
---

# Use draekien/design-system's components wherever its registry ships one

## Context and Problem Statement

dia drew its controls with two sets of components: stock shadcn/ui wrappers in `src/renderer/src/components/ui/` (ADR-0005, ADR-0049) and copies of `draekien/design-system` registry items in `src/renderer/src/components/` (#233). The copies had drifted from the registry because each was edited in place (`gap-2` where the registry has `gap-related`, no `ListGroup`, no `useTable`), and the registry now ships its own `button`, `checkbox`, `switch`, `toast`, `spinner` and `chip`. Which file should dia use when both shadcn and the registry provide a component, and how does dia keep its copies equal to the registry?

## Decision Drivers

* dia's controls should look and behave as on https://design-system.wpei.me, the same as its tokens do (ADR-0107).
* A copied component must be re-pullable with one CLI command and checkable with a diff.
* A difference dia needs from the registry must survive the next re-pull.

## Considered Options

* Install the registry item wherever the registry ships one, unchanged except for listed local patches
* Keep the shadcn wrappers and restyle them with the design-system tokens
* Install registry items only for components shadcn does not have

## Decision Outcome

Chosen option: "Install the registry item wherever the registry ships one, unchanged except for listed local patches", because it is the only option where dia's controls equal the registry's and a re-pull is mechanical.

* `pnpm dlx shadcn@latest add draekien/design-system/<item>` writes each item to `src/renderer/src/components/` (the `components` alias). `src/renderer/src/components/ui/` holds only the stock shadcn wrappers the registry does not ship. This amends ADR-0049, which placed every wrapper in `components/ui/`.
* The shadcn `button`, `checkbox`, `switch` and `toast` are deleted; every caller and every shadcn wrapper that rendered the shadcn `Button` uses the registry's.
* A registry file is not edited except for the local patches listed in `docs/designs/design-system-components.md`, which the next re-pull puts back. The procedure to re-pull and check the result is in that spec.
* A registry file is exempt from the `cva` rule in `src/renderer/CLAUDE.md`: the registry writes its variants as lookup objects.
* `@dia/renderer-plugin` exports the registry components; a change to that set changes `PLUGIN_API_VERSION`.

### Consequences

* Good, because every button, checkbox, switch, toast and spinner matches the design-system playground.
* Good, because a re-pull is one CLI command followed by a diff against the registry.
* Bad, because the registry Button has only 24 px and 32 px heights, so dia's 36 px and 40 px buttons became 32 px.
* Bad, because the CLI also rewrites `package.json` to the registry's older dependency versions and appends token CSS on every run; each re-pull reverts those changes by hand (`docs/reasoning/2026-10-24-shadcn-add-installs-cn-npm-package.md`, `docs/reasoning/2026-12-19-shadcn-theme-item-install-leftovers.md`).

## Pros and Cons of the Options

### Keep the shadcn wrappers and restyle them with the design-system tokens

* Good, because no caller changes.
* Bad, because dia's controls differ from the registry's in markup and behaviour (no `hold` or `confirm` button, no toast type marks), and every restyle is a further edit to keep up with.

### Install registry items only for components shadcn does not have

* Good, because the Button migration is avoided.
* Bad, because the most used control, the button, keeps a different look from the design system.

## More Information

* Spec: `docs/designs/design-system-components.md` (scope, install procedure, local patches, the Button size and variant mapping).
* Issue: #413. Upstream: draekien/design-system#142 (`ListRowAction`), after which that local patch is dropped.
