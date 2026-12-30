# A `loading` registry Button is `aria-disabled`, not `disabled`

**Date:** 2026-12-19

## Context

ADR-0108 replaced the shadcn `Button` with the `draekien/design-system` registry `Button`. A busy button such as Settings › Plugins › Load changed from `disabled={busy}` with a spinner child to `loading={busy}`. `plugins/dia-settings/plugin-settings.test.tsx` then failed: it read `(button as HTMLButtonElement).disabled`, which was `false` while the load ran.

## Reasoning / Learning

The registry `Button` passes `disabled={disabled || loading}` and `focusableWhenDisabled={loading ? true : focusableWhenDisabled}` to Base UI. A Base UI button that is disabled but focusable renders no native `disabled` attribute; it renders `aria-disabled="true"`, keeps its tab stop, and ignores clicks. `loading` also sets `aria-busy="true"` and draws a progress bar along the bottom edge; it draws no spinner.

| Prop | `button.disabled` | `aria-disabled` | Focusable |
| --- | --- | --- | --- |
| `disabled` | `true` | absent | no |
| `loading` | `false` | `"true"` | yes |

## Implication

A test of a busy registry button asserts `button.getAttribute('aria-disabled') === 'true'` (or `aria-busy`), not `button.disabled` or `toBeDisabled()`. A test that clicks a `loading` button and expects nothing to happen still holds, because the button ignores presses.
