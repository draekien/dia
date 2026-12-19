---
name: dia
description: A desktop app that runs Claude Agent SDK agents for many projects in the background, notifies the user when an agent needs input, and shows what every agent is doing.
colors:
  signal-orange: "oklch(0.6895 0.181 45.98)"
  orange-ink: "oklch(0.145 0 0)"
  orange-text: "oklch(0.55 0.18 38)"
  ground: "oklch(0.985 0 0)"
  raised-sheet: "oklch(1 0 0)"
  ink: "oklch(0.145 0 0)"
  muted-ink: "oklch(0.49 0.012 286)"
  hairline: "oklch(0.925 0.003 286)"
  quiet-fill: "oklch(0.967 0.001 286.375)"
  error-red: "oklch(0.577 0.245 27.325)"
  needs-input-amber: "oklch(0.7 0.15 70)"
  failed-red: "oklch(0.55 0.22 25)"
  finished-green: "oklch(0.55 0.15 145)"
typography:
  display:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.33
  heading:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  title:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.43
  body:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
  micro:
    fontFamily: "Mona Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 500
    lineHeight: 1.4
  mono:
    fontFamily: "Geist Mono Variable, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
rounded:
  checkbox: "5px"
  sm: "6px"
  floor: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  card: "18px"
  panel: "34px"
  full: "9999px"
spacing:
  run: "0px"
  related: "8px"
  row-inset: "8px"
  hit-min: "24px"
  section: "24px"
  row: "44px"
  hit-coarse: "44px"
components:
  button-primary:
    backgroundColor: "{colors.signal-orange}"
    textColor: "{colors.orange-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  list-row:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.floor}"
    padding: "0 {spacing.row-inset}"
    height: "{spacing.row}"
  status-dot:
    textColor: "{colors.muted-ink}"
    rounded: "{rounded.full}"
    size: "10px"
  entity-media:
    backgroundColor: "{colors.raised-sheet}"
    textColor: "{colors.muted-ink}"
    typography: "{typography.micro}"
    rounded: "{rounded.full}"
    size: "24px"
  tooltip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
---

# Design System: dia

<!-- impeccable:design-map -->
Name: dia
Colors: primary: signal-orange oklch(0.6895 0.181 45.98); tertiary: needs-input-amber oklch(0.7 0.15 70); neutral: ground oklch(0.985 0 0); primary: orange-ink oklch(0.145 0 0) (+8 more in the sidecar)
Fonts: Mona Sans Variable (display, heading, title, body, label, micro); Geist Mono Variable (mono)
Spacing: run 0px, related 8px, row-inset 8px, hit-min 24px, section 24px, row 44px, hit-coarse 44px
Radius: checkbox 5px, sm 6px, floor 6px, md 8px, lg 10px, xl 14px, card 18px, panel 34px, full 9999px
North Star: "The Dispatch Desk"
Rules:
- The One Voice Rule. Amber marks every warning and alert.
- The No Middle Dot Rule. Text dia writes never uses the middle dot (U+00B7) as a separator.
- The Content-Is-Mono Rule. The agent's *literal output* — code, file paths, tool names, command strings, and other verbatim snippets — renders in the mono family.
- The Flat Frame Rule. At rest there is one level.
Elevation:
- Field rest: shadow-xs
- Popover lift: shadow-md
- Dialog lift: shadow-lg
Don't:
- Don't build a generic AI-chat-SaaS look — no gradient hero treatments, no bubble-chat marketing polish, nothing that reads as a hosted product's landing page.
- Don't default to a raw terminal-multiplexer aesthetic — no bare ASCII-art borders, no zero-chrome-for-its-own-sake tmux-default look.
- Don't use amber, red or green for decoration or emphasis; they mean warning, error and finished.
- Don't separate text with a middle dot (U+00B7), per the No Middle Dot Rule.
- Don't pulse for a finished agent; a finished agent does not need the user, and a pulse there makes the needs-input pulse easier to ignore.
- Don't hand-roll a record list as a `<ul className="divide-y">` with its own row markup, or draw a status as a bespoke dot; use the Record lists components.
Do:
- Do keep color roles deliberate: primary for action/selection, the neutrals for structure, amber for warnings, red for errors and green for a finished agent, per the One Voice Rule.
- Do use mono for all literal agent/session content and sans for all dia chrome, per the Content-Is-Mono Rule.
- (+3 more)
Map: src/renderer/src/index.css
Map: .impeccable/design.json
Map: plugins/dia-tools/approval-dialog.tsx
Map: docs/
Map: src/renderer/src/components
Full: .impeccable/design-full.md (read a section when you need its detail)
