---
name: dia
description: A desktop app that runs Claude Agent SDK agents for many projects in the background, notifies the user when an agent needs input, and shows what every agent is doing.
colors:
  signal-orange: "oklch(0.6895 0.181 45.98)"
  orange-ink: "oklch(0.145 0 0)"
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
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "32px"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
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

## Overview

**Creative North Star: "The Dispatch Desk"**

dia is a polished native desktop app in the lineage of Linear, Arc, and Raycast: crisp, neutral surfaces; deliberate, sparing color; motion that responds to what the user just did rather than performing for its own sake. The user sends agents out to work and does not watch them. The UI's first job is to show, in one list, which agents need the user and what the others are doing, and then to get out of the way: one agent's tab fills the window at a time, and the rest keep working out of view.

The colour palette is neutral greys with one orange accent; amber, red and green mark agent status. Density is that of a desktop tool: 14px body text, 44px record rows, hairline dividers instead of cards, and one accent.

This system explicitly rejects two adjacent aesthetics: the generic AI-chat-SaaS look (gradient hero treatments, bubbly chat-marketing polish, anything that reads as a hosted product's landing page) and the raw terminal-multiplexer look (bare ASCII borders, zero-chrome, tmux-default starkness). dia is a native app that happens to run agent sessions — not a wrapped terminal, and not a product being sold.

**Key Characteristics:**
- Neutral palette with one orange accent, in a light and a dark theme, with each color role used deliberately
- Sans + mono pairing: sans for chrome and UI copy, mono for session/code content
- Amber, red and green carry severity only: amber for a warning or alert, red for an error, green for a finished agent
- Records are drawn with the draekien/design-system components (`List`, `Status`, `Entity`, `Figure`, `RelativeTime`) on dia's own tokens
- Responsive, non-choreographed motion: transitions confirm actions, they don't perform

## Colors

The palette is the draekien/design-system tokens: a neutral grey ramp (hue about 286) with one orange accent and three severity colours. The frontmatter holds the light theme; the `.dark` block in `src/renderer/src/index.css` redefines every role at the dark end of the same ramp, and `.impeccable/design.json` lists both values.

### Primary
- **Signal Orange** (`--primary`): the selected sidebar row and sub-navigation entry (as a `bg-primary/10` tint), the one primary action in a dialog, the composer's send button when it can send, and every focus ring (`--ring`: the same value in the dark theme, `oklch(0.64 0.2 40)` in the light theme). Used only as a fill or ring, never as text. Never used for status.
- **Orange Ink** (`--primary-foreground`): dark text and icons on a Signal Orange fill.
- **Orange Text** (`--primary-text`): orange text and icons on the background: a link's hover colour in `Empty` and `Item` descriptions, and the update icon in the status bar. Light `oklch(0.55 0.18 38)`; dark the same value as Signal Orange.

### Tertiary
- **Needs-input Amber** (`--pulse-amber`): an agent that needs input, a context window near its auto-compact threshold, and other warnings.
- **Failed Red** (`--pulse-red`): a failed agent's status dot.
- **Error Red** (`--destructive`): error text, a failed plugin's status dot and its `failed` verb in the startup stream, destructive buttons and invalid fields.
- **Finished Green** (`--pulse-green`): a finished agent, until the user shows its tab.

### Neutral
- **Ground** (`--background`): the window background and the content area.
- **Raised Sheet** (`--card`): the sidebar, cards, popovers, the session rail cards and avatar backgrounds.
- **Ink** (`--foreground`): body text and icons.
- **Muted Ink** (`--muted-foreground`): captions, metadata, hints, the working and idle status dots.
- **Hairline** (`--border`): 1px dividers, field borders and the scrollbar thumb.
- **Quiet Fill** (`--secondary`): hover fills, the neutral `secondary` button and the code surface.

Charts use `--chart-1` to `--chart-5`, and code highlighting uses Shiki's github-light and github-dark colours with the `--syntax-*` set for plain code text and diff lines; neither set is used for chrome.

### Named Rules
**The One Voice Rule.** Amber marks every warning and alert. Red marks every error. Green marks a finished agent. No element uses these colours for decoration or emphasis: diff added and removed lines are neither warnings nor errors, so they do not use them. Amber and red pulse only on the status indicator. The OS-drawn close button's red hover is not dia's and does not follow this rule (ADR-0039).

**The No Middle Dot Rule.** Text dia writes never uses the middle dot (U+00B7) as a separator. Use layout spacing, a line break, a comma or a sentence instead: `3 steps, Bash failed, 12s`, not the same parts joined by middle dots. Data from elsewhere shown verbatim, such as a skill's `argumentHint`, keeps its own characters.

## Typography

**Display/UI Font:** Mona Sans (`Mona Sans Variable`, self-hosted via `@fontsource-variable/mona-sans/wdth.css`) — a variable sans with a width axis for chrome, labels, and UI copy. Wired as `--font-sans` in `src/renderer/src/index.css`.
**Mono Font:** Geist Mono (`Geist Mono Variable`, self-hosted via `@fontsource-variable/geist-mono`) — for code, file paths, tool names, and other literal agent output. Wired as `--font-mono`. Mona Sans and Geist Mono are separate families, so the Content-Is-Mono Rule alone decides which one a piece of text uses.

**Character:** Crisp and native-feeling, closer to an IDE or terminal-adjacent tool than a marketing document. The sans carries structure and labels; the mono carries literal/technical content, so the two are never used interchangeably for the same kind of information.

### Hierarchy

A fixed `rem` scale (Tailwind v4 defaults, product-appropriate ~1.125–1.2 ratio); no fluid `clamp()`. Hierarchy is carried by size **and** weight together, not size alone. The design-system components use the named sizes `text-title`, `text-body`, `text-label` and `text-micro`, defined in `@theme`.

- **Display** — `text-display` (1.5rem / semibold): reserved for empty-state moments and the new-thread page's `text-2xl` headline; dia has no marketing headlines.
- **Heading** — `text-base` (1rem) / semibold: card, section, and form titles (e.g. "Permission requested"). This is the top of the shipped chrome hierarchy.
- **Title** — `text-title` (0.875rem / semibold): a record's name in a list row.
- **Body** — `text-sm` (0.875rem): UI copy and chrome, and agent **prose** message bodies; all sans. Weight `font-medium` marks a label within body-size text.
- **Caption** — `text-xs` (0.75rem): status labels, overview activity lines, metadata, field hints, tool-event rows, path chips. `text-label` is the same size at medium weight.
- **Micro** — `text-micro` (0.625rem / medium): avatar initials only.

Numbers compared down a column use tabular figures (`tabular-nums`, which `Figure` sets).

### Named Rules
**The Content-Is-Mono Rule.** The agent's *literal output* — code, file paths, tool names, command strings, and other verbatim snippets — renders in the mono family. Everything else, including the agent's *prose* (paragraphs, lists, and headings inside a Markdown message) and all of dia's own chrome (buttons, labels, dialogs), renders in the sans family. The two are never mixed within one span of text: mono is a signal that "this is a literal string," so widening it to whole prose bodies would drain that signal. An overview activity line follows the same rule: a `TodoWrite` item is sans, a tool call such as `Edit src/main/index.ts` is mono.

## Layout

The window is a resizable sidebar (14rem to 32rem, default 18rem) beside one content area; both start at the window's top edge, and their 32px top rows share one line with the native window controls (ADR-0039). The content area shows one tab, page or Settings dialog at a time.

Spacing follows named steps from `@theme`: `run` (0) between parts that read as one, `related` (8px) between related items, `section` (24px) between sections, and a record row of 44px (`row`) with an 8px inset (`row-inset`). A pointer target is at least 24px (`hit-min`), and 44px on a coarse pointer (`hit-coarse`).

Lists of records are container-aware: below 768px (`--container-abbreviate`) a `ListRowFact` set to `abbreviate` shows its short form, and below 640px (`--container-hide`) a fact set to `hide` is removed. Pages are `@container`s, so this follows the page width, not the window width.

The transcript and composer sit in one centred column capped at Narrow, Default or Wide. Settings pages are centred columns of at most `max-w-2xl`.

## Elevation & Depth

The window has one resting level. The sidebar and the content area are separated by a 1px Hairline border, and regions inside them by hairline dividers, not shadows. Elevation is a state response — an open dialog, popover, tooltip or command palette — never ambient decoration.

### Shadow Vocabulary
- **Field rest** (`shadow-xs`): inputs and outline buttons, so a control reads as pressable on the flat ground.
- **Popover lift** (`shadow-md`; the design-system preview card uses `--shadow-popover`): popovers, menus, selects and preview cards.
- **Dialog lift** (`shadow-lg`): modal dialogs and alert dialogs, to distinguish "what needs my answer now" from the flat resting surface.

### Named Rules
**The Flat Frame Rule.** At rest there is one level. The sidebar and the content area, and the regions inside them, are separated by borders and dividers, not shadows. Elevation appears only in direct response to an open dialog or overlay.

## Shapes

Corners come from one base radius, `--radius` (10px), scaled: buttons use 6px (`rounded-sm`), other controls (inputs, popovers, tooltips) 8px (`rounded-md`), dialogs 10px (`rounded-lg`), list rows 6px (`rounded-floor`), checkboxes 5px, and cards 18px (`rounded-card`). Status dots, avatars and scrollbar thumbs are full circles or pills. Borders are 1px Hairline; a status dot's ring is 1.5px (`--status-media-ring`). Nothing uses a sharp 0px corner or a pill-shaped button.

The status dot's fill tells states apart by shape before colour: a dashed ring (not started or idle), a half-filled dot (in progress or parked), a full dot (every other state).

## Components

### Buttons
- **Shape:** gently rounded (6px, `rounded-sm`), small and consistent with a native-app control, never sharp-square and never pill-shaped.
- **Source:** the `draekien/design-system` registry `Button` (`components/button.tsx`, ADR-0108). A link styled as a button uses `buttonClass({ variant, color, size })` and carries `data-slot="button"`, its `data-variant` and, when it sets a colour, its `data-color`.
- **Primary** (`variant="filled"`, the default): Signal Orange fill with Orange Ink text, used only for the single clear primary action in a given dialog (e.g. "Approve" in a permission prompt).
- **Outline:** a 1px control border on the background, for secondary actions that need a visible edge (`Try again`, `Change`).
- **Ghost:** text only, with a Quiet Fill on hover, for the majority of buttons in dense rows and menus.
- **Secondary** (`color="secondary"`): a Quiet Fill button, used where an action must read as neutral, such as the composer's action button while there is nothing to send.
- **Destructive:** an Error Red fill with background-coloured text (`color="destructive"`), only on the step that confirms a deletion: an alert dialog, or a button that turned into its own confirm in place inside a popover over a dialog (Settings › Worktrees › End → Confirm), where an alert dialog would stack a third overlay.
- **Inline:** text in the surrounding colour with a 30% underline that turns solid on hover; it takes no size.
- **Toggle group:** an unselected item has Muted Ink text; the selected item has a Quiet Fill and dark text.
- **Sizes:** `sm` 24px and `md` 32px (the default), and square `icon-sm` 24px and `icon` 32px. An icon-only button has an `aria-label`. dia has no 36px or 40px button.
- **Busy:** a labelled button whose action is running sets `loading`: it keeps its label and icon, draws a progress bar along its bottom edge, stays focusable and reports `aria-busy` and `aria-disabled`. An icon-only button shows a `Spinner` in place of its icon while busy.
- **Focus:** a 2px ring-colour outline 2px outside the edge; no scale or bounce. Disabled is 50% opacity.

### Spinner
The registry `Spinner` (`components/spinner.tsx`): a 16px ring with a 2px border that turns, in the current text colour, hidden from screen readers. The work it shows is announced in a polite live region or a visually hidden label beside it. It is the only element in dia that uses `animate-spin`, and it stops turning under reduced motion.

### Switch
The registry `Switch` (`components/switch.tsx`): a 28px by 16px track with the muted words `Off` and `On` beside it. The checked state is read from `aria-checked`, not from the words.

### Status Indicator (signature component)
The one component the whole system is built around. A small dot on an agent's overview row and its place in the collapsed rail, in six states: amber with a pulsing ring (needs input), red with a pulsing ring (failed), a neutral dot with a slow opacity pulse (working), a steady half-filled neutral dot (parked: the agent waits for its usage limit to reset), green steady (finished, until the user shows the tab), and a dashed neutral ring (idle). A parked agent turns amber (needs input) only when the user can resume it: its limit has reset, its reset time is unknown, or Claude Code is not signed in. Only amber and red get the ring, because only those states block on the user and also raise an OS notification; the working pulse is slow and neutral so it reads as activity, not as a call for attention. All motion stops under reduced-motion settings, leaving the color. A legend or filter sample renders the dot still (`still`), because it stands for a status rather than reporting one. This is the system's single sanctioned "loud" element per the One Voice Rule. The dot is the design-system `StatusMedia` (10px, a 1.5px ring) coloured per state, so its shapes match every other status dot: full, half-filled (parked) and dashed (idle).

### Startup stream
Shown in the pane area from launch until the workspace loads (`StartupStream`, ADR-0089). An append-only log of the current Host run's startup steps in caption size: each line starts with its offset from the first step (`+0.31s`, sans, muted, tabular figures). A Host step is one sans sentence (`Starting the Host`, `Loading 4 eager plugins`, `Host ready`). An eager plugin's line is its name in mono in a fixed-width column, then a sans verb (`loading`, `loaded`, `failed`, `waiting`, `restart required`, `skipped`) and its load time in muted tabular figures; `failed` is Error Red in medium weight, and a failure message or the missing service keys follow on up to two lines in muted mono. Each new line enters with `animate-stream-enter`, still under reduced motion. The log scrolls and stays on its newest line until the user scrolls up. Under a hairline, one pinned sans line names the step in progress with the working status dot (`Waiting on` + the plugin in mono, `Loading the workspace`) and its elapsed time (`6.2s`, muted, hidden from screen readers); only the label is a polite live region.

### Toast
The registry `Toast` (`components/toast.tsx`), stacked at the bottom right, driven by the one `toast` manager in `components/toaster.tsx`. Each toast draws a mark for its type (`info`, `success`, `warning`, `error`; no type draws `info`), and screen readers reach it as a dialog in the `Notifications` region. dia uses it only for the failure of an action that has no open dialog to show it in, such as Unarchive or Archive. A failure toast has `type: 'error'`: the title names the action that failed and the agent, the description gives the reason, and its mark is the crossed circle. Every mark is muted ink: the registry tells toast types apart by shape, not colour. A failure toast may carry one action, such as `Try again` or `Show details`. The failure toast of an action that ran in the background, such as Archive or Delete, stays until the user closes it or the failure is resolved.

### Plugin failure
Shown in place of a component a plugin supplied that threw while drawing (`PluginFailed`, the shadcn `Empty` block). In an area of the window, such as the sidebar, the content area, a Settings page or an adapter panel: an error-red warning icon tile, `The <plugin> plugin failed to show this`, the error in mono on the secondary surface (four lines at most), then an outline `Try again` and a ghost `Open Plugins`. When dia cannot tell which plugin supplied it, the title is `This failed to show`. In a session rail card: one caption line with a small error-red warning icon, the error in mono on one line, and a `Try again` link. In the header row, the status row under the composer and the status bar: a small ghost button with an error-red warning icon and the plugin's name in regular-weight mono, labelled `The <plugin> plugin failed to show this. Try again`, which draws the entry again. A failed dialog, icon or status line shows nothing. While the `dia-workspace` plugin is not running, the content area shows the same block with the reason as the error.

### Original UI strip
A 32px draggable row across the top of the window, above the layout, shown while dia's original UI is shown (Ctrl+Alt+Shift+O). Ground surface, hairline below, caption-size Ink: `Showing dia's original UI`, then an outline `sm` `Show plugins again`. It leaves the window controls free.

### Account Banner
A one-line strip under the title bar, above the main tab, shown while any agent is parked because the account refused its turn. Neutral surface, caption-size muted text and ghost buttons, never amber or red. It reads, in priority order: `Claude Code is not signed in. Run claude auth login, then [Retry]`; `Usage limit has reset, 2 agents waiting [Resume all]`; `Usage limit reached, reset time unknown, 2 agents waiting [Resume all]`; `Usage limit reached. You can resume 2 agents at 14:30`; `Usage limit reached. dia resumes 2 agents at 14:30`. The wording names who resumes the agents. A parked agent's transcript ends with a notice and, when only the user can resume it, a `Resume` button. After the resume the notice keeps only its cause, and a `Resumed at 14:35` marker replaces the `continue` message dia sent.

### Tool approval
An alert dialog shown while an agent's dia tool call waits for the user's approval (`plugins/dia-tools/approval-dialog.tsx`). It shows the oldest waiting request: the request's title as the heading, then a muted line naming who asked (`From a run in dia (assistant)`, `From a run`, or `From an agent outside dia`). Under it, `Before` and `After` captions over two mono blocks on the secondary surface, side by side from the `sm` width, each scrolling past 16rem; an empty text reads `(empty)` in muted sans. The footer reads `2 more waiting` in muted caption text on the left while other requests wait, then an outline `Decline` and a primary `Approve`. It has no close button; Escape and a click outside leave it open, and it closes only when no request is waiting.

### Workspace Save Failure
A one-line strip under the Account Banner and above Workspace Problems, shown while the last workspace save failed or left out a thread's worktree or session. Caption-size foreground text after a small error-red warning icon, wrapping when long. It reads `dia could not save your workspace. Changes since the last save will be lost when dia closes.`, or `Thread "brave-otter" was saved without its worktree, which thread "calm-heron" holds.` It has no buttons and goes away when a save succeeds in full.

### Workspace Problems
A one-line strip under the Account Banner and any Workspace Save Failure, shown while dia holds a stored agent or project it could not load, or a tab it skipped when importing an older workspace, that the user has not decided on. Same surface as the Account Banner: neutral, caption-size muted text, never amber or red. It reads `A workspace problem needs your decision` or `2 workspace problems need your decision`, then a ghost `Review` button. `Review` opens a dialog with up to two groups, `Could not be loaded` and `Skipped when importing`, separated rows of: the name in medium weight, a caption (`Agent in dia`, `Project with 3 agents`, `Tab in dia`), and the reason under it. A decode reason is mono; a skipped tab reads `Shares session 9c37a1b2… with brave-otter` with the id or path in mono. A stored row offers ghost `Keep for later` (hidden until dia restarts) and outline `Delete…`, which opens an alert dialog naming what dia deletes from its records and that the worktree directories and Claude Code transcripts stay on disk. A skipped tab offers ghost `Discard` and an outline import button that names what it drops (`Import without its session`). A failed action shows its reason in error red under its row. The strip and dialog go away once nothing is left to decide.

### Thread list
- **Purpose:** the left sidebar. It lists every open thread (a run the user started that is not archived), grouped by project, and lists a project only while it has an open thread, under a caption-size muted `Threads` label, and above them the sections plugins add, so the user knows which runs need them without opening a tab. It is also the only way to switch tabs: there is no tab strip. A tab or project a plugin owns (ADR-0081) is not listed in the project groups.
- **Header:** a search input (`Ctrl+P`, `⌘ P` on macOS, focuses it; `↓` moves into the list; `Enter` with a query shows the first matching agent; `Esc` clears it), a filter icon button whose popover holds one checkbox per status with its count, "Hide projects with no matches" and "Clear filters" (a dot on the button marks an active filter), an add-project icon button that opens the directory picker, and a New thread icon button (`SquarePen`, tooltip `New thread Ctrl+N`) that opens the new-thread page. `Ctrl+N` and the `New thread` command palette entry do the same.
- **Meta group:** pinned above all projects, with a count of open proposals, and hidden while a search or filter applies. A meta branch waiting for approval is a row in this group. Under the header, each tab a plugin's `MetaThreadSourcesSlot` source owns (Creator threads) is a standard thread row in no project, in workspace order; its menu has no Archive. Each source adds a hover `+` icon button to the header (tooltip `New Creator thread`) that opens its draft. Meta rows come first in arrow-key order and show as status indicators after the Meta marker in the collapsed rail.
- **Pages:** under the Meta group, one row per page a plugin adds to the `layout` plugin's `PagesSlot` list (ADR-0061), sorted by the page's `order`, then by plugin name and id: its icon and label, the selected-row fill while the page shows, hidden while a search or filter applies. In the collapsed rail each page is its icon after the Meta marker, with the label as tooltip. A page fills the content area under a one-item breadcrumb with its label; selecting an agent closes it.
- **Row:** status indicator, tab name, and one caption-size second line. A tab in `bypassPermissions` adds `Full access` at the right end of its name line, in caption size and medium-weight foreground text as in the composer's settings line, and its tooltip and accessible name end with `, Full access`. The second line is the reason for an agent that needs input or failed, else the activity line (the in-progress `TodoWrite` item in sans, else the last tool call in mono); a working agent whose turn ended while subagents it started still run reads `2 subagents running` (`1 subagent running` for one), in sans. `F2` or the row menu renames the agent in place. While the thread is being archived or deleted, its name and second line are muted, the second line reads `Archiving…` or `Deleting…`, the row does not open, and its menu has no Archive or Delete items.
- **Drafts:** above the `Threads` label, a caption-size muted `Drafts` label over one row per unsent draft, oldest first: a `PenLine` icon, the draft's first non-blank line (`Empty`, muted, when it has none), and its target's name in caption size, muted, at the right end. The row of the open draft uses the selected fill. A hover `X` action discards the draft. Hidden while there are no drafts, and while a search or filter applies.
- **Row menu:** Show, Rename, then Archive and a destructive Delete…. Archive runs at once, with or without a worktree. Delete opens an alert dialog that names the worktree path it deletes with any uncommitted changes, and the branch and Claude Code transcripts that stay; a failed delete shows an error toast with `Try again`. A failed archive shows an error toast with `Show details`: `Could not archive <name>` over the first line of the reason, or `<name>: worktree still on disk` over `Programs may be holding files in it.` (off Windows, `dia could not delete all of its files.`). `Show details` opens an alert dialog titled `Could not archive <name>`, or `<name> is archived, but its worktree is still on disk`, which is `sm:max-w-md` wide and scrolls its body past `60vh`. For a thread that was not archived the body is the reason in muted body text. For a folder left on disk it is, in order, the muted body sentence `dia could not delete the files in the worktree. Close the programs using it, then try again.`, the path in caption mono, the reason in caption Error Red and, on Windows, the programs holding it with `End` → `Confirm` as in Record lists › Worktrees. With several threads each section has its thread name as a semibold body-size heading. `Try again` shows its loading state while a retry runs. A toast's `Show details` pressed while the dialog is open adds its threads to the dialog. Its footer is `Close` and `Try again`; `Close` keeps the toast, and Escape first disarms an armed `Confirm`. Delete of a thread whose folder stays on disk shows the leftover toast of Record lists › Worktrees. On a row in a multi-selection of 2 or more the menu holds only `Archive N threads…`.
- **Order:** project order is fixed and set by the user by dragging a project header, or from the keyboard (`Space` lifts, `↑`/`↓` move, `Space` drops, `Esc` cancels, with the new position announced); a status change never moves a project group. Inside a group, rows keep the order of the project's tabs; a status change never moves a row. A parked agent's second line reads `Resumes 14:30` when dia resumes it, or `Resets 14:30` when the user does.
- **Overflow:** project groups collapse. A collapsed group's header shows its most urgent status and a count of its agents; while a search or filter applies, every group is open and counts read `n of total`. Groups are separated by a hairline divider. `↑`/`↓` move between headers and rows, `→`/`←` open and close a group, and the list has one tab stop.
- **Project menu:** New thread, Reveal in Explorer, Import existing sessions…, then Select all threads (disabled while the group shows no rows) and, for a project with 2 or more open threads, `Archive all N threads…`, then Remove project. `Archive N threads…` and `Archive all N threads…` open one alert dialog that counts the threads, lists the worktree paths it deletes (scrolling past 8 lines) and the branches and transcripts that stay, and says how many targets the filters hide; the threads then archive one after another, and one error toast, `Could not finish archiving N threads`, names the first 5 that failed, then `and K more`; its `Show details` dialog has one named section per thread. Removing a project opens a dialog that lists every agent, worktree and transcript to be removed, enables "Remove" once the project name is typed, and then shows each item's progress.
- **Empty:** while projects exist but none has an open thread (and no search or filter applies), the `Threads` label sits over a dashed-outline `Empty` reading `No threads` over the muted `Threads you start appear here.` and an outline `sm` New thread button (`Plus`) that opens the new-thread page. Hidden in the collapsed rail. A project header carries no `git` tag.
- **Archived:** archived threads are listed in Settings › Archived threads, not in the sidebar. Showing an archived agent shows its transcript with no composer, above the caption "This agent is archived. Its transcript is read-only."
- **Collapsed rail:** `Ctrl+B` or the sidebar toggle in the content header collapses the sidebar to a narrow rail: the Meta marker first, then one status indicator per agent, with a hairline between projects and a tooltip naming project, agent, status and activity.
- **Width:** dragging the sidebar's edge resizes it between 14rem and 32rem (default 18rem); double-clicking the edge resets it, and with the edge focused `←`/`→` resize and `Home` resets. A click on the edge does nothing.
- **Top row:** the `dia` wordmark row is a window drag area, level with the window controls.
- **Selection:** selecting a row shows that agent's tab; the selected row uses a primary-tinted fill and a medium-weight name, never a status color and never an edge stripe.
- **Multi-selection:** `Ctrl`-click (`⌘`-click on macOS) toggles a row of a project group into a selection and `Shift`-click selects the range from the anchor (the last row clicked without `Shift`) to the clicked row, within one project; a plain click or `Esc` clears it, as do a search or filter change and collapsing that project. A row in the selection has a `bg-sidebar-primary/5` tint and a 1px inset `sidebar-primary/50` ring on all four sides, so it stays distinct from the visible row's fill, and its accessible name and tooltip end with `, selected`, after any `, Full access`. Meta rows cannot be selected.

### Tabs
- **One visible:** exactly one agent's tab fills the content area. There are no split panes.
- **Selecting:** a tab is selected from its sidebar row. The content area's header row holds the sidebar toggle, a breadcrumb `project › agent`, the worktree branch for an archived tab (an open tab shows it under the composer), the transcript width control, the session rail toggle, the bottom panel toggle and the right panel toggle (each only while a plugin has added a panel to it), any button a plugin adds (`HeaderActionsSlot`, placed by its `order`), and the window status (plugin loading, update, a `Ctrl` `K` hint with one space-separated part per key, `⌘` `K` on macOS). The header row is a window drag area; its content stays clear of the window controls. A divider separates it from the transcript.
- **Transcript width:** the transcript and composer sit in one centred column, capped at one of three widths (Narrow, Default, Wide) chosen app-wide from the content header or Settings › General; a narrower content area fills the column.
- **Background tabs:** tabs that are not visible keep running and show their status in the sidebar and the collapsed rail only.
- **Messages:** the user's messages sit in a tinted bubble on the right. The agent's text renders as plain Markdown on the left, with no bubble. A file path in inline code (`src/a.ts:12`) or a Markdown link destination (`[report](out/report.md)`) is an `a[data-file-link]` with the typeset link style (inherited colour, weight 500, an underline at 30% of the text colour that turns solid on hover, the focus ring) and wraps across lines like any link; inline code inside it keeps its tint. A click opens the file in the pane's File panel. A command, a version or a host name in inline code stays plain code.

### Turn steps
- **Shape:** a native `<details>` in the assistant turn, collapsed by default. Each run of consecutive thinking and tool steps forms one section; the agent's text always stays visible between sections. Expanding a section shows its thinking and tool rows, indented `pl-6` so each row's icon lines up under the summary text. A re-render keeps the open state.
- **Finished summary:** a chevron that turns 90° when open, then `N steps, 12s` in caption size, muted. When one tool call failed it names the tool, `N steps, Bash failed, 12s`; when more failed it counts them, `N steps, 2 failed, 12s`. Either reads in foreground text, not red. A screen reader hears the same text, `3 steps, Bash failed, 12s`. The duration runs from the section's first part to the text after it; it is left out when unknown. Durations of a minute or more read `1m 5s`.
- **Running summary:** the turn's last section shows the activity line in place of the count: a neutral pulsing dot, the latest step (tool name and target in mono, or `Thinking` in sans) or the turn's named state, and the time since the section's first part. While a running call's input still streams, the target's place reads `receiving input, 10.7 KB` in tabular figures, growing every 256 bytes. It replaces the separate activity line; the dot stops under reduced motion and the label is `aria-live="polite"`. When the turn stalls (30 s with no new activity; a new input size counts as activity), the dot stops pulsing, and `Interrupt & retry` and `Resend` show on their own row under the summary, never inside `<summary>`.
- **Tool rows:** the tool name, then its target, or `receiving input, 10.7 KB` while a running call's input still streams. A check when the call succeeded, an `X` in foreground text when it failed (screen readers hear "failed"). A row with output is itself a disclosure and shows a `muted/60` background on hover. The target truncates at the row's end and carries its full text as a `title`.
- **Focus:** every `<summary>` in the transcript shows the app ring (`focus-visible:ring-[3px] ring-ring/50`), never the browser's default outline.
- **Subagent cards:** a call that started a subagent (Claude Code's `Agent` tool) shows as an outline `Item` card outside any section, in live and restored turns. It holds a `Bot` icon, the subagent's description in medium weight with its type in muted mono after it, and its facts at the right in caption-size tabular figures: `Running, 7 tools, 42s`, `Failed, 3 tools, 1m 5s`, or `2 tools, 8s` once done. One line under the title shows the latest action while it runs (tool name and target in mono, `Thinking`, or the first line of its text), `Failed: <first line of the error>` in foreground text over up to two lines when it failed, or the first line of its result when done. A background subagent (`run_in_background`) stays `Running` after its turn ends, until Claude Code reports it finished; a subagent Claude Code reports `stopped`, or one still running when the Claude Code process ends, reads `Failed`. A card is a button that opens the Subagents right panel on that subagent; the card the panel shows uses the `muted` fill. In an archived transcript a card is not a button. When a card ends a running turn, the activity line shows under the turn, not on an earlier section.
- **HTML previews:** an `html_preview` call shows as an outline `Item` card outside any section once the call returns, in live, restored and archived turns; a section with steps on both sides of it splits into two. The header holds a `PanelTop` icon, the call's title in medium weight, truncated with its full text as a `title`, and a ghost `sm` `Expand` button with `Maximize2` at the right. Under it the agent's document runs in a sandboxed iframe in dia's light or dark tokens, as tall as its content up to 480px (160px before its first measurement), scrolling beyond 480px. `Expand` opens a dialog 90% of the window tall and up to 1400px wide that shows the document at full size, closed by Escape or its close button. A running, denied or failed call keeps its tool row. A subagent's call shows the same card among its steps in the Subagents panel.
- **Agent images:** a finished tool call that showed image files (a `Read` of a png, jpg, jpeg, gif, webp or svg, or an MCP result naming `[Image: source: <path>]`) has a 64px-tall thumbnail of each distinct file under its row, outside the output disclosure, in a wrapping row indented `pl-6`. While a section is collapsed, the same thumbnails show in a strip under its summary line, at most eight, then `+N` in caption-size muted tabular figures; the strip hides while the section is open. A thumbnail is a bordered `muted` button, `cursor-zoom-in`, at most 160px wide with the image cropped to fill (`object-cover`); its accessible name is `Open <file name>` and its `title` is the full path. A local image in an agent's Markdown (`![chart](out/chart.png)`, a relative path resolving against the pane's working directory) draws inline at most 480px wide and 320px tall, uncropped. A click on either opens a dialog 90% of the window tall and up to 1400px wide, titled with the path in mono, showing the image at fit size with a zoom bar centred at its bottom (Zoom out, the zoom level as a button that returns to fit, Zoom in) that zooms up to 800% of natural size. The file is read from disk on every view; when it is gone, the image's place reads `Image no longer at <path>` in caption-size muted text with the path in mono. An `html_preview` call at turn level has no thumbnail, because its card shows the document.
- **Agent videos:** a local `.webm` or `.mp4` in an agent's Markdown (`![login flow](test-results/video.webm)`) draws a paused player with Chromium's controls: a bordered, `rounded-md`, black 16:9 box at most 480px wide, the video contained in it, so the thread does not move when metadata loads. Its accessible name is the alt text, else the file name, and its `title` is the full path. The File panel draws the same player at the panel's width, under the path, size and Reveal in File Explorer. When the video cannot be loaded, its place reads `Video no longer at <path>` in caption-size muted text with the path in mono. A video has no thumbnail under a tool row and does not join the image viewer. While no plugin provides the player, a reply shows a file link named by the alt text, else the file name, that opens the file in the File panel, or reveals it in File Explorer where the Markdown opens no files; the File panel shows the file name as an Inline button that reveals it in File Explorer.
- **Not collapsed:** notices, errors, permission, question and plan cards, and HTML previews, stay outside sections. A turn restored from history, and a turn with no steps, have no section.
- **Turn footers:** after a turn's last message, plugins add lines through the `chat` plugin's `TurnFootersSlot` list. `dia-cost` adds the turn's token count, `~95k tokens`, in caption size and muted ink like the steps summary, foreground on hover. Focus or hover opens a tooltip with `In`, `Out`, `Cache read` and `Cache write` in full; a screen reader hears `94,860 tokens: 4 in, 759 out, 92,484 cache read, 1,613 cache write`. The line sits under the turn's last reply or error, above any notice that follows it (a park notice keeps its `Resume` button under it). A turn still running, or one that used no tokens, has no line. A parked turn resumed with `continue` has one line under the reply before the park notice and one under the resumed reply; when it parked before any reply, one line under the resumed reply counts both. `dia-creator` adds a change line to Creator turns in the same caption style: `Loaded weather`, then the commit (`a1b2c3d feat: add weather plugin`, or `3 commits` with a tooltip listing each), then a link-style `Revert` once the turn has ended. Reverting shows a `Spinner` in its place; a reverted turn reads `a1b2c3d reverted in e4f5a6b`. A plugin that did not reload reads `weather did not reload; the previous version is running` in foreground ink. On the newest turn with commits a second line reads `2 commits not merged` with `Merge`, then `Merged in f00dbab`. A failed revert or merge is a `role="alert"` caption in error red with git's reason. A turn that committed nothing and loaded nothing has no line.

### Composer
- **Shape:** one `InputGroup` holding the attachment chips, the text and two controls: Attach (`Plus`) bottom-left and the action button bottom-right. The `Plus` glyph, the text and the settings line's first label share one left edge.
- **Empty session:** while the session has no messages, no running turn and nothing queued, the heading and composer sit centred as one group a little above the pane's middle (the group's centre at 45% of the height): the new-thread page's heading, `What are we building today in <project>?`, with the project name as plain text, and its placeholder is `Describe the work`. For a worktree, the branch is in a bordered label in muted caption mono at the right end of the row under the composer, empty or not. When the session stops being empty it moves to the bottom edge over 250ms, ease-out; under reduced motion it moves at once.
- **Text:** one line tall when empty; it grows with its text up to about 10 lines (`max-h-60`), then scrolls. The border changes to the ring colour on focus over 150ms.
- **Settings line:** under the box, the model, thinking level and permission mode as borderless text triggers in caption size, for example `Opus 5.5`, `Medium effort`, `Auto mode`, separated by spacing only. Only `Full access mode` (`bypassPermissions`), which runs tools without asking while plugin changes still ask, reads in foreground weight; every other setting is muted. While the session rail's Context card is not on screen and the context is at 75% or more, or the last compaction failed, the line's right end shows `78% context` in the context colour, before the worktree branch label when there is one; clicking it brings the Context card into view.
- **Action button:** an icon button with no visible text. It is neutral (`secondary`) while there is nothing to send and primary when it can send, with a 150ms colour change; a new icon fades in over 150ms. `ListPlus` means queue, `ArrowUp` means send now, `Square` means stop. The icon follows the turn, the text and the held Cmd/Ctrl key; the accessible name is `Send`, `Queue`, `Steer now` or `Stop`, and a change is announced politely. The tooltip names what Enter does and how to reach the other mode, with `⌘` on macOS and `Ctrl` elsewhere.
- **Queued messages:** a left-ruled separator marker above the composer (`ListPlus`, **20 queued**, then `send in order when this turn ends` or `send with your next message`) and a stack of dashed, opaque, one-line bubbles, right-aligned at most 80% wide. A front bubble with attachments is 54px, with a row of up to four 20px chips and `+N`. The newest is in front; up to three older ones sit 22, 12 and 6px higher, the first at 70% colour with its text, the others as outlines at 55%. Pointer or focus opens the stack upward over the transcript into a 250px list in send order with a faded top edge, where each row shows Send now, Edit and Remove icon buttons on hover or focus. Escape closes it.
- **Attachments:** a row of `Attachment` chips above the text, wrapping. An image shows its thumbnail and opens a preview; a file or folder shows its path relative to the project (`docs/`, `src/main.ts`), or absolute outside it. A rejected file stays as an error chip with its reason (`Too large, 3.75 MB max`) and is not sent; a path gone at send time reads `missing` in the transcript. Files come from Attach, drop (the composer outlines in primary and shows `Drop to attach`), paste, or `@` with a path menu. Backspace at the start of an empty caret removes the last chip.
- **New-thread page:** the content area with no tab open, or after any New thread entry. A `text-2xl` semibold `h1`, centred: `What are we building today in <Project>?`, or `with the Creator?` for a plugin target; the target name is the picker trigger, underlined with a hairline and followed by a muted chevron, listing projects, then plugin targets, then `Add a project…`. With no projects it reads `What are we building today?` above an outline `Add a project…` button, and the composer is disabled. The composer sits under it at `max-w-2xl`, at least `min-h-20`; Enter sends. For a project target, `Loading commands…` shows above the composer while the project's commands load, and typing `/` or `@` opens the same command or path menu as a thread's composer; a plugin target has neither menu. Its settings line holds the model, thinking level and startup permission mode for a project target; a plugin target has no settings and no Attach. A git project adds the workspace control at the line's right end: a ghost `sm` trigger with `GitBranch` naming the checkout's branch (`detached at 1a2b3c4` for a detached HEAD), or `Worktree from origin/main`. Its popover starts with a `Worktree` switch over a one-line caption, then a searchable branch list: with Worktree off, picking a branch switches the checkout (an alert dialog asks first while another thread is working there; uncommitted changes show `main has uncommitted changes. Commit or stash them first, or turn on Worktree.` in error red); with it on, the list offers the default base first, marked `default`, then remote and local branches. A failed Send shows its reason in error red above the composer; a worktree's setup steps show under it while it is created. The breadcrumb reads `New thread`.
- **Placeholder:** names what sending does now: `Message this agent, or type / for commands` while idle, `Queue a message for after this turn, or type / for commands` or `Steer this turn, or type / for commands` during a turn.

### Session rail
- **Shape:** a column of tray cards, 288px wide, 16px in from the top and right edges of the session pane, over the transcript. The column has no panel, border or background; the pane shows between the cards. No card has a shadow, per the Flat Frame Rule.
- **Card:** a tray: a `bg-muted` sheet with 12px corners and 4px padding, holding a title strip and the facts under it. The title strip is a `bg-card` sheet with 8px corners, a hairline inset ring and 12px by 8px padding, holding the card's name (`CardName`, an `h3` under the rail's visually hidden `Session details` `h2`). The facts are a labelled `CardFacts` grid with 12px by 8px padding: the label column on the left, and each value on one line, ending in an ellipsis at the card edge with its full text in the fact's `title`. A card whose rows draw no fact is not shown; it appears once a row draws one. While no card has a fact, a dashed-outline `Empty` reads `Nothing to show yet` over the muted `Cards appear here as the agent works.` When every card or row is hidden in Settings, one small card reads `All cards hidden` with a ghost `Show cards`.
- **Actions:** a card that plugins added actions to has a `⋮` `CardAction` at the right of its title strip, always visible, named and tooltipped `<title> actions`. It opens one menu, aligned to the card's right edge and as wide as its longest label, with a separator between one plugin action and the next. An action that asks first opens an `AlertDialog`, `max-w-md` from the `sm` breakpoint, with a title, a description, `Cancel` and a button naming the result; closing it returns focus to the `⋮`. The `Pull requests` card has `Unlink merged`, disabled while nothing is merged, and `Unlink all`, which asks: the title `Unlink 3 pull requests?` (`Unlink 1 pull request?` for one), the description `Nothing changes on GitHub. To link one again, ask the agent.` and the button `Unlink all`. Both items are disabled while the run has no linked pull request. The temporary rail stays while a card's menu or dialog is open.
- **Cards from dia:** each card holds the rows that name its category, in row order.
  - Session: `Context` (a meter, coloured neutral up to 50%, amber by 75% and red at the auto-compact threshold or after a failed compaction, then `62%` in medium-weight tabular figures, titled with the exact tokens, then a ghost `icon-sm` button with the `LayersMinus` icon, named and tooltipped `Compact conversation`, showing a `Spinner` while compacting and, while another turn runs, disabled with the tooltip `Available when this turn ends`), then `Compaction` (why the last compaction did not run, red when it failed; only after a compaction did not run); `Tokens` from `dia-cost` (`620,773 tokens` in tabular figures, titled `Main agent loop, all turns`); one `Running` line per background task with its description.
  - Dev servers (hidden while no background command has printed a local URL): one line per origin, labelled `Server`, holding an underlined link whose text is `host:port` (the host alone on the default port), titled with the full URL; a click opens it in the default browser.
  - Tasks: one line per item of the last `TodoWrite` list, labelled `Now`, `Next` or `Done`; `Next` items muted, `Done` items muted and struck through.
  - Plan limits (from `dia-cost`, hidden while the adapter reports no plan limits): one line per window, labelled `Session`, `Weekly` and `Weekly, Fable` for each per-model window, each a meter coloured like the Context meter (red at 90%) and `34%` in tabular figures, titled `34% used, Resets 3:30 pm`; then `Read` with the time of the last read and, at the right, a ghost `icon-sm` `Refresh plan limits` button with the tooltip `Read the plan limits again`, disabled and showing a `Spinner` while a read runs.
  - Pull requests (from `dia-pull-requests`): one line per pull request the agent linked to the run, labelled `#295`, holding a link with the title, then the state and checks (`Open, 1 check failing`) in muted `xs` text; the repository while reading and the `gh` failure after a failed read, in place of the title. A click shows the pull request in the `Pull request` right panel; `Ctrl`+click (`⌘`+click on macOS) or a middle click opens it in the browser.
- **Room:** the cards show only while they fit beside the transcript column: the pane must be at least the column's maximum width plus 320px. While they show, the column moves left only as far as the cards need, over 200ms. When they do not fit they are hidden.
- **Toggle:** the header's `GalleryVerticalEnd` button, `Ctrl+Shift+B` (`⇧ ⌘ B` on macOS). While the cards fit it turns them on or off, saved app-wide. While they do not fit it shows them over the transcript until a pointer or focus goes outside them, or `Escape`. The rail is not shown in an empty session.
- **Composer warning:** while the rail is off or does not fit, or the Context row or the Session card is hidden, and the context is 75% full or the last compaction failed, the composer shows a ghost `sm` `88% context` button in the meter's colour; a click shows the row, its card and the rail.
- **Plugins:** a plugin adds a row to the `chat` plugin's `RailRowsSlot` list (ADR-0061, ADR-0109). Each row names a category; rows whose categories match ignoring case and surrounding spaces share one card, titled as the lowest-order row spells it. Cards are ordered by their lowest row order, rows by their `order`, then by plugin name and id. Which cards and rows are hidden is saved app-wide.

### Right panel
- **Shape:** a region at the right of the session pane, beside the transcript, not over it. A 1px Hairline left border separates it from the transcript; it has the pane's background and no shadow, per the Flat Frame Rule. It is closed by default.
- **Header:** a 40px row over a hairline divider. With one panel it shows the panel's title in caption size; with two or more it shows a borderless `Select` of the panels' titles instead.
- **Body:** the panel a plugin renders for the tab, scrolling within the region.
- **Panels from dia:** Changes (a header row with a borderless `Select` labelled Compare: `Since session start` by default, `Uncommitted`, `Branch vs base` and `Each turn`, the choice kept per run; a ghost `Refresh` icon button, its icon spinning while it reads, for the three working-tree views. A summary line: `3 files` in medium weight, `changed since the session started` (or `since the last commit`, or `since branching from main`) muted, then the line counts. Line counts read `+5` in `--syntax-addition` and `−1` in `--syntax-deletion`, a zero side left out. Each file row shows the name in medium-weight mono, its folder muted and truncated, `new`, `deleted`, `renamed` or `moved` in muted text, and its counts; a renamed file reads `old.ts → new.ts`, each name truncating on its own, and a moved one (same name, another folder) reads its name once; an open renamed or moved row shows the full `old/path →` in muted text and `new/path` below it, both in mono caption size and wrapping, above its patch; a row opens to its patch in place as `.dia-code` rows with new-side line numbers, added and removed marks, and no height cap, and an open patch stays open when the list is read again. Each turn lists turns newest first with space between them, headed by `Turn 3` and the prompt in medium weight. Every empty state is an `Empty` with a title and one sentence: `No changes since the session started`, `No uncommitted changes`, `No changes against main`, `No changes yet`, `No commits yet` with a `Show since session start` button, `No base branch`, `Not a git repository`, and `Could not read the changes` with `Try again`; `Reading the working tree…`, `Reading turns…` and `Reading the diff…` after 150 ms. In muted small text: `Could not read the diff of this file.`, `No text changes`, `Changes show when this turn ends` and `No file changes`). From `dia-pull-requests`: Pull request (the pull request the rail card chose, else the first linked; with two or more, a borderless `Select` of `#295 title` above it. A header with the title in medium weight, `#295`, a status dot for the state (empty for a draft, half for open, full for merged or closed), the author, `+1,200 −34` in tabular figures, `base ← head` in mono, and the actions `Open in browser`, `Refresh` and a ghost `Unlink`. Then hairline-separated sections: Checks (a status dot per check, empty while pending, half when skipped, full when finished, Error Red only when failed, each linking to its run; `No checks`), Reviews and comments (author in medium weight, the review kind muted, a relative time; the body as Markdown through `dia-markdown`, plain text while it is not loaded; `No reviews or comments`) and Description (`No description`). While reading: the number over skeleton lines; after a failed read: the `gh` message. `No pull requests linked to this run`). Subagents (12px padding. With no subagent chosen, or after `All subagents`: `2 subagents in this thread` and a `List` with one row per subagent, its description then three facts: a status dot, half while running and full otherwise and Error Red when failed, with `Running`, `Failed` or `Done`; the tool count; the time; with none, an `Empty` titled `No subagents in this thread` with `Subagents appear here when the agent uses the Agent tool.`. A subagent opened from the list takes focus on its title; `All subagents` returns focus to its row. A chosen subagent: a ghost `All subagents` button with a `ChevronLeft`, the description in medium weight, a muted line with the status (Error Red when failed), the type in mono, the tool count and the time, then hairline-separated sections. Once settled: `Result` (the report the subagent handed back, else the `Agent` output without its `agentId` and usage trailer), or `Failed` in Error Red with the error text, as Markdown; then Prompt; then Steps. While running: Steps, then Prompt. Prompt is muted mono at caption size with its line breaks kept, at most `max-w-prose` wide, limited to 6 lines with a ghost `Show full prompt` (then `Show less`) when the limit hides text. Result and Prompt carry a ghost icon button `Copy result` / `Copy prompt` in their header, whose icon is a check for 2 s after copying. Steps shows each step as the transcript shows it, the last 8 under a ghost `Show N earlier steps` when there are more; `Starting…` with a pulsing running dot while running with none, `No steps recorded` otherwise). From `dia-files`: File (one file, read-only, shown by `openFile`. A header over a hairline: the path as given in mono caption size, truncated, with the absolute path as its tooltip; then a row of the size in muted tabular figures (`4.2 KB`, `12.5 MB`), the outline `sm` `ToggleGroup` `Rendered` / `Source` for a Markdown file up to 1,000,000 bytes, and a ghost `sm` `Reveal in File Explorer` button with `FolderOpen` at the end. Text draws as `.dia-code` rows 20px tall that never wrap, with the gutter as wide as the last line number's digits; the view scrolls in both directions and keeps only the rows near the viewport. A requested line is centred and carries the highlighted line mark. A Markdown file opens Rendered through `dia-markdown`, or Source when a line is requested; an image draws at its own size up to the panel width; a video draws the player of **Agent videos**, whose text when it cannot be loaded is `Video no longer at <path>`, and the 50 MB limit does not apply to it. Messages in muted small text: `No file open.`, `Loading…` after 150 ms, `File no longer at <path>`, `Binary file, not shown`, `File is 51 MB; dia shows files up to 50 MB`, `<path> is not a file`, `Could not read <path>: <message>`, `Cannot open <path>`).
- **Width:** one third of the session pane until the user drags the left edge; a dragged width keeps its share of the pane as the window resizes. At least 240px, and never wide enough to leave the transcript area under 400px, except in a pane under 640px, where the transcript area narrows instead. The edge is a focusable separator with a 2px `--border` line on hover and a 3px `--ring` line on focus: arrow keys step 16px (64px with `Shift`), `End` widens to the maximum, `Home` or a double-click returns to one third.
- **Per tab:** each tab keeps its own open state, chosen panel and width while dia runs; after a restart every tab is closed.
- **Toggle:** the header's `PanelRight` button, `Ctrl+Alt+B` (`⌥ ⌘ B` on macOS), pressed while the region is open. It is hidden while no plugin has added a panel.
- **With the session rail:** the rail cards stay over the transcript area. Whether they fit is measured on the transcript area that remains beside the region.
- **Plugins:** a plugin adds a panel to the `chat` plugin's `PanelsSlot` list (ADR-0061). Every panel applies to every chat tab; panels are ordered by their `order`, then by plugin name and id. An archived tab shows no region.

### Bottom panel
- **Shape:** a region under the transcript and composer of the session pane, not over them. It spans the transcript area only; the right panel beside it keeps its full height. A 1px Hairline top border separates it from the composer; it has the pane's background and no shadow, per the Flat Frame Rule. It is closed by default.
- **Header:** a 40px row over a hairline divider. With one panel it shows the panel's title in caption size; with two or more it shows the same borderless `Select` of the panels' titles as the right panel.
- **Body:** the panel a plugin renders for the tab. The body does not scroll as a whole; the panel sizes itself to the region.
- **Panels from dia:** Terminals (a 36px row of tabs, one per terminal of the run: a status dot, half-filled while running and full once exited, then the title in mono; the selected tab in the `bg-primary/10` fill, the others muted, an exited tab's tooltip naming its exit code; at the row's end a ghost `Stop` or `Remove` for the selected terminal and a ghost `Plus` icon button, `New terminal`. Under the row the selected terminal fills the rest of the region in mono on the pane's background. With no terminals: `No terminals` in muted body text over an outline `New terminal` button, centred).
- **Height:** 280px until the user drags the top edge; at least 160px, and never tall enough to leave the transcript and composer under 240px. The edge is a focusable separator: `ArrowUp` and `ArrowDown` step 16px, `Home` or a double-click returns to 280px.
- **Per tab:** each tab keeps its own open state, chosen panel and height while dia runs; after a restart every tab is closed.
- **Toggle:** the header's `PanelBottom` button, `Ctrl+J` (`⌘ J` on macOS), pressed while the region is open. The shortcut is handled before the focused element receives it, so it works while a terminal has focus. It is hidden while no plugin has added a bottom panel. While a dialog is open, none of these window shortcuts act (the `hotkeys` design spec (deleted, in git history)).
- **Plugins:** a plugin adds a panel to the `chat` plugin's `BottomPanelsSlot` list (ADR-0061). Every panel applies to every chat tab; panels are ordered by their `order`, then by plugin name and id. An archived tab shows no region.

### Inputs / Fields
- **Style:** a 1px Hairline border on a transparent background (`bg-input/30` in the dark theme), 8px corners, 36px tall, `shadow-xs`, muted placeholder.
- **Focus:** the border turns to the ring colour and a 3px ring at 50% opacity, the same treatment as buttons.
- **Error / Disabled:** an invalid field (`aria-invalid`) has an Error Red border and ring, per the One Voice Rule, with the message in caption size Error Red under it; it does not pulse. Disabled is 50% opacity.

### Record lists
Lists of comparable records use the draekien/design-system registry components in `src/renderer/src/components` (`list.tsx`, `status.tsx`, `entity.tsx`, `figure.tsx`, `relative-time.tsx`, `meter.tsx`, `table.tsx`, `preview-card.tsx`), which plugins import from `@dia/renderer-plugin`. They draw on dia's tokens, not the registry's own theme.
- **List:** 44px rows with 6px corners and no dividers, one tab stop, `↑`/`↓`/`Home`/`End` between rows of that list only (a `List` nested in a row is its own list). A row is `ListRowSubject` (name, then a muted description), one `ListRowFact` per compared value, and, at its end, `ListRowAction` ghost icon buttons shown on row hover or keyboard focus, one per action or one `More actions` menu trigger. A row with no page of its own renders its `ListRowLink` as a `div`. Loading rows are `ListRowLoading` with the same parts. Free-form detail under a row is a `basis-full` child of a `flex-wrap` row.
- **Status:** a `StatusMedia` dot, then `StatusName`, then an optional muted `StatusDescription`. The dot's fill is the state's progress (`none`, `half`, `full`); its colour is Muted Ink or Ink, and Error Red only for a failed state.
- **Entity:** a 24px `EntityMedia` avatar with initials (`initials()` from `@dia/renderer-plugin`) on Raised Sheet, then `EntityName` and an optional `EntityDescription`.
- **Figure** and **RelativeTime:** a number in tabular figures and a moment relative to now; both switch to a short form in an abbreviated fact.
- **Where:** Settings › Plugins, MCP servers, Meta repo findings, Worktrees and Claude Code.
- **Plugins:** one line per plugin: a disclosure chevron, the plugin's Status as a dot alone (Failed in error red; the word in its accessible name and tooltip), the name, and at the row's end one action group shown on row hover or keyboard focus: a `ListRowAction` Reload (`Load` when not loaded) and a `ListRowAction` `More actions` menu with Unload, Set folder… and Use bundled (only for a folder override). Tab on the row moves to Reload, then to More actions. Expanding the row shows the error, a refused folder, the folder (`Bundled` or `Folder`, path in mono), memory against the limit, what the plugin replaces, wraps or changes in the UI (one `xs` muted line each, slot, plugin and entry names and errors in mono, for example `Replaces layout.sidebar from dia-threads`) and background activities. Plugins that failed, need a restart, failed their last reload or had a folder refused are listed first and open expanded.
- **Claude Code plugins and marketplaces:** names, facts and detail wrap; nothing ends in an ellipsis. A name is medium `sm`; facts and the text under a row are `xs` muted, errors in error red. The name and facts have 6px of padding above and below, so wrapped lines stay clear of the text under the row and of the next row. An installed plugin's row holds its marketplace and its scopes with versions as facts, the enable switch, a `More actions` menu, and each load error in error red under the row. An offered plugin's row holds its marketplace, `Installed (scopes)` once installed or an outline `sm` `Install` menu button before, and its description in two lines at most under the row. A marketplace's row holds `N installed`, `ListRowAction` Refresh and Remove buttons, and its origin under the row. The switch and `Install` are always shown; `More actions`, Refresh and Remove show on row hover or keyboard focus. Tab moves from the row to each enabled control in turn, so the switch and `Install` carry `data-list-row-action` and `tabIndex={-1}`. These lists have no peek.
- **Worktrees:** a row per worktree dia created: the branch in mono, the owner as description, a Status fact (`In use` half, `Needs decision` none, `Kept` full, `Files left` half, `Removed` full) and a muted fact column: the changed-file count, or for `Files left` the reason the folder could not be deleted, in mono, truncated, full text in its title. A `Files left` row shows an outline `md` `Delete files` button (`Deleting…` while pending); the `More actions` `ListRowAction` menu, shown on row hover or keyboard focus, holds Keep and destructive Remove for `Needs decision`, and Remove for `Kept`; a failed action shows an error toast, `Could not delete the files of <branch>` or `Could not remove <branch>`, with the reason in mono. When a worktree becomes `Files left` while dia runs, a neutral toast that stays until dismissed, or until the folder is deleted, reads `Worktree folder still on disk` over `<branch> (<owner>)` (branch in mono; the reason stays on the row) with an `Open Worktrees settings` action. On Windows, when the file system rejects `Delete files`, a popover 24rem wide opens below that button, aligned to its end edge, in place of the error toast (no dialog), holding a design-system card: `Programs using <branch>` (branch in mono) over `dia could not delete the folder while these run.`, then one facts row per process holding the folder (name in mono, `PID n`, and `Current folder` and/or `Has a file open`) with an outline `md` `End` beside it, or muted `Part of dia` for dia's own processes; `Looking for programs using this folder…` over two skeleton rows while it looks, and `Deleting the files…` over the same skeleton rows while dia deletes the files again; an empty lookup reads `No program dia can see is using this folder. A program running as administrator may hold it.` and a failed one `Could not look up programs: <reason>` (reason in mono) in error red, each over an outline `md` `Look again`; `Some programs may be missing from this list.` in the card footer when the lookup was partial. `End` confirms in place: the same button turns destructive and reads `Confirm` (accessible name `End <name> (PID n)`), and the holder's holds line reads `Ending it loses unsaved work in it.` (for `explorer.exe`, `Ending it closes the taskbar and every File Explorer window. Windows starts it again.`); it goes back to `End` after 5 seconds, on blur, or on Escape, and a second Escape closes the popover. While the process ends the button reads `Ending…`. After ending, the list reloads, or shows why under the holder in `xs` error red: `This list is out of date.`, `Windows refused: <detail>` or `Could not end the program: <detail>`; when no holder is left dia deletes the files again and closes the popover.

### Navigation
The sidebar is the primary navigation. Any command palette or agent switcher reads as an overlay (Raycast-style), not a further persistent chrome element. Every setting lives in one Settings dialog, with a 2 rem margin to the window on every side from 640 px wide. Its left nav lists the pages under four group labels: App (General, Terminals), Agents (Threads, Archived threads, Adapters, Text generation, MCP servers), Projects (Projects, Worktrees, Checkout sync) and Plugins (Plugins, Meta repo, and every page a plugin adds without naming a group). A breadcrumb sits over the page. Threads has one section, `Session details`, with the caption `Cards and rows shown beside a thread. A card with nothing to show stays hidden until it has content.` in caption-size muted text, then a checkbox per session rail card in rail order; a card with two or more rows has a checkbox per row indented under it, disabled while the card is unchecked. Projects starts with a `Projects folder` section: its heading, the caption `Add project opens the folder picker here.` in caption-size muted text, then a row with the folder in `xs` mono (truncated, full path in its title), or `Not set` in muted `sm` text, and at its right end an outline `md` `Choose…` button that opens the folder picker and a ghost `md` `Clear` button, disabled while no folder is set. Under it, a `Projects` section lists every registered project, including those the sidebar hides: its name, its directory in muted mono, and a `…` menu with Reveal in Explorer and Remove project. Archived threads lists archived threads under a caption per project; clicking a name closes Settings and shows the thread, and its `…` menu has Unarchive and Delete…. Unarchive runs at once with no dialog; when the worktree cannot be restored from its branch, an error toast reads `Could not unarchive <name>` above the reason. Each page shows an `Empty` when it has nothing to list. Meta repo shows the remote and branch, adds or changes the remote, and pushes; a refused push lists each finding by description, `file:line` and short commit in mono, under one line in error red, and never the secret; the command palette has one Settings item, and its search also lists each Settings page.

## Do's and Don'ts

### Do:
- **Do** keep color roles deliberate: primary for action/selection, the neutrals for structure, amber for warnings, red for errors and green for a finished agent, per the One Voice Rule.
- **Do** use mono for all literal agent/session content and sans for all dia chrome, per the Content-Is-Mono Rule.
- **Do** keep to the one resting level, reserving elevation for dialogs and overlays, per the Flat Frame Rule.
- **Do** make motion responsive to real actions (tab switch, row selection, status change) — confirm, don't choreograph.
- **Do** draw a list of comparable records with `List`, its states with `Status`, people and agents with `Entity`, and compared numbers with `Figure`, per Record lists.

### Don't:
- **Don't** build a generic AI-chat-SaaS look — no gradient hero treatments, no bubble-chat marketing polish, nothing that reads as a hosted product's landing page.
- **Don't** default to a raw terminal-multiplexer aesthetic — no bare ASCII-art borders, no zero-chrome-for-its-own-sake tmux-default look.
- **Don't** use amber, red or green for decoration or emphasis; they mean warning, error and finished.
- **Don't** separate text with a middle dot (U+00B7), per the No Middle Dot Rule.
- **Don't** pulse for a finished agent; a finished agent does not need the user, and a pulse there makes the needs-input pulse easier to ignore.
- **Don't** hand-roll a record list as a `<ul className="divide-y">` with its own row markup, or draw a status as a bespoke dot; use the Record lists components.
