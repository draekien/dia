# Terminal font

Issue #354. `dia-terminals` draws each terminal in the font the user set in Windows Terminal, or in a font the user sets in dia, instead of the app's monospace font.

## Success criteria

1. On Windows, with a Windows Terminal `settings.json` whose `profiles.defaults.font` is `{ "face": "Fisa Code", "size": 12 }`, a new terminal has `fontFamily` `"Fisa Code", <app monospace stack>` and `fontSize` 16.
2. A `font` on the Windows PowerShell profile in `profiles.list` overrides `profiles.defaults.font`, field by field.
3. With a family or size saved under Settings › Terminals, terminals use it whatever Windows Terminal says, and an open terminal changes font without being reopened.
4. With no Windows Terminal `settings.json` and nothing saved, terminals use the app's monospace stack at 12 px, as before this change.
5. A `settings.json` that fails to parse or decode gives the result of criterion 4, and the Host logs a warning naming the file.

## Decisions taken without the user (`--auto`)

| Decision | Chosen | Why |
| --- | --- | --- |
| Which Windows Terminal profile | The profile whose `guid` is `{61c54bbd-c2c6-5271-96e7-009a87ff44bf}` or whose `commandline` ends in `powershell.exe` (case-insensitive) | A terminal on Windows runs `powershell.exe` (`shell.ts`). The guid is the built-in Windows PowerShell profile in Windows Terminal's `defaults.json` (github.com/microsoft/terminal, `src/cascadia/TerminalSettingsModel/defaults.json`); Microsoft Learn does not list it. |
| Which `settings.json` | The first that exists of: stable `%LOCALAPPDATA%\Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json`, preview `…\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState\settings.json`, unpackaged `%LOCALAPPDATA%\Microsoft\Windows Terminal\settings.json` | The three locations on learn.microsoft.com/windows/terminal/install, "settings.json file". |
| Size unit | Windows Terminal's `font.size` is in points; dia converts it to CSS px (`× 4 / 3`). dia's own setting is in px. | learn.microsoft.com/windows/terminal/customize-settings/profile-appearance: "This sets the profile's font size in points." xterm.js's `fontSize` is in CSS px (unverified in the xterm.js typings; checked in the app). |
| Parser | `JSON.parse` through `Schema.fromJsonString`; a file with comments or trailing commas falls back (criterion 5) | The issue specifies the fallback; no new dependency. |
| When detection runs | Once, when the Host entry starts | Windows Terminal edits apply after the plugin reloads or dia restarts. |
| Pre-1.10 `fontFace`/`fontSize` keys | Not read | Windows Terminal 1.10 (2021) replaced them with `font`. |
| Setting location | A Settings › Terminals page, saved in `<dataDir>/settings.json` of `dia-terminals` | Matches `dia-worktrees`' `workspace-settings.ts` and ADR-0063. |

## Interface

### `font.ts` (platform-neutral, imported by both entries)

```ts
/** A font family name the user typed: trimmed, not empty. */
export const FontFamily: Schema.String with trimmed + non-empty checks
/** A font size in CSS px, from 6 to 72. */
export const FontSize: Schema.Finite with 6..72 check

/** The font saved under Settings › Terminals; a null field leaves that field to detection. */
export const TerminalFontSetting = Schema.Struct({ family: Schema.NullOr(FontFamily), size: Schema.NullOr(FontSize) })

/** The font found in another terminal's settings, sizes in CSS px. `source` names that terminal. */
export const DetectedTerminalFont = Schema.Struct({
  source: Schema.Literal('Windows Terminal'),
  family: Schema.NullOr(Schema.String),
  size: Schema.NullOr(Schema.Finite)
})

/** What the Settings page and every terminal read: the saved setting and the detected font. */
export const TerminalFontSettings = Schema.Struct({ setting: TerminalFontSetting, detected: Schema.NullOr(DetectedTerminalFont) })

/**
 * The xterm.js `fontFamily` and `fontSize` for `settings`: each field comes from the setting, then
 * the detected font, then `fallbackFamily` (the app's monospace stack) and 12 px. A chosen family
 * is quoted and put before `fallbackFamily`, so a missing font falls back per glyph.
 */
export const resolveTerminalFont: (settings: TerminalFontSettings, fallbackFamily: string) => { fontFamily: string; fontSize: number }
```

### `calls.ts`

```ts
/** The terminal font settings now, then after each change. */
export const FollowTerminalFont = Rpc.make('FollowTerminalFont', { payload: {}, success: TerminalFontSettings, stream: true })
/** Saves the Settings › Terminals font. */
export const SetTerminalFont = Rpc.make('SetTerminalFont', { payload: { setting: TerminalFontSetting } })
```

### Host internal modules

- `windows-terminal-font.ts`
  - `windowsTerminalFont(text: string): Result<Option<DetectedTerminalFont>, SchemaError>` — decodes a `settings.json` text; returns none when neither the Windows PowerShell profile nor `profiles.defaults` sets a face or size. A size that converts to a value outside `FontSize` is dropped.
  - `detectWindowsTerminalFont(localAppData: string | undefined): Effect<Option<DetectedTerminalFont>, never, FileSystem | Path>` — reads the first existing file of the three locations. No `LOCALAPPDATA` or no file: none, logged at info. An undecodable file: none, logged as a warning with the file path.
- `font-settings.ts`
  - `makeTerminalFontSettings(dataDir, detected): Effect<TerminalFontStore, never, FileSystem | Path>` with `follow: Stream<TerminalFontSettings>` and `set(setting): Effect<void>`. A missing or undecodable `<dataDir>/settings.json` reads as both fields null; a failed write is logged and changes nothing (as `workspace-settings.ts`).
- `host.ts` reads `LOCALAPPDATA` through `Config`, calls `detectWindowsTerminalFont` only when `process.platform === 'win32'`, then serves both calls.

### Renderer

- `terminals-panel.tsx`: `makeTerminalFontAtom(ctx)` makes one atom following `FollowTerminalFont`, which `renderer.ts` passes to the panel and the Settings page; `hooks/use-terminal-font-settings.ts` reads it. `TerminalView` takes the resolved `{ fontFamily, fontSize }`; it creates the terminal with them, and when either changes it sets `terminal.options` and calls `fit.fit()`. Until the font settings load the panel renders no terminal; if the call fails it resolves as both fields null with no detection.
- `terminal-settings.tsx`: `TerminalSettingsPage` with a Font family input and a Font size input (px). Each input's placeholder is the value that applies when it is empty; a line under the heading names the detected font ("Detected from Windows Terminal: Fisa Code, 16 px") or says none was found. A field saves on blur or Enter; clearing it saves null.
- `renderer.ts` adds the page to `SettingsPagesSlot` (`id: 'terminals'`, `order: 47`, label `Terminals`, `TerminalSquareIcon`) and a search-only `Settings › Terminals` command to `CommandsSlot`.

## Refinement Record

| Round | Finding | Tag | Decision |
| --- | --- | --- | --- |
| 1 | Strategic Programming: `DetectedTerminalFont.source` as a one-value literal reads as caller-specific. | minor | Rejected: the page names the source to the user, and a second source adds a literal without changing callers. |
| 1 | Information Hiding: the renderer computing the family stack means it knows about quoting. | minor | Rejected: the fallback stack comes from the container's computed CSS, which only the renderer has; `resolveTerminalFont` hides the quoting. |
| 1 | Correctness: a terminal created before the font loads would redraw in a second font. | major | Applied: the panel renders no terminal until the font settings load or fail. |
| 1 | Correctness: whether xterm.js re-measures cells after `options` change is unverified. | minor | Applied as a check: criterion 3 is observed in the app (columns change after a size change). |
| 1 | Define Errors Out of Existence: a size outside 6–72 px or an empty family could reach xterm.js. | major | Applied: `FontSize` and `FontFamily` checks on the setting schema; the page validates through them before saving. |
| 2 | Define Errors Out of Existence: a detected Windows Terminal size (for example 60 pt → 80 px) bypasses the `FontSize` range. | minor | Applied: `windowsTerminalFont` drops a converted size outside `FontSize`. |
| 2 | Naming: two files named `settings.json` (Windows Terminal's and the plugin's). | minor | Rejected: the plugin file follows `dia-worktrees`; each module names its file by full path in logs. |

Round 2 left no blocker or major finding; rounds stopped. No escalations.
