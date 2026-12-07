# What reading the Windows Terminal font depends on

**Date:** 2026-12-07

## Context

Issue #354: `dia-terminals` draws each terminal in the font Windows Terminal uses for the Windows PowerShell profile (`plugins/dia-terminals/windows-terminal-font.ts`). Four facts about Windows Terminal and xterm.js decide how that code works.

## Reasoning / Learning

- Windows Terminal's `font.size` is in points ("This sets the profile's font size in points", learn.microsoft.com/windows/terminal/customize-settings/profile-appearance). xterm.js's `fontSize` is in CSS px. 12 pt is 16 px (`× 4 / 3`). Copying the number unchanged draws the terminal at 75% of the size Windows Terminal uses.
- The built-in Windows PowerShell profile's guid `{61c54bbd-c2c6-5271-96e7-009a87ff44bf}` appears only in Windows Terminal's `src/cascadia/TerminalSettingsModel/defaults.json` (github.com/microsoft/terminal), not on Microsoft Learn. A user's `settings.json` can list that profile with only `guid` and `name`, and no `commandline`, so the code matches the guid or a `commandline` ending in `powershell.exe`.
- `settings.json` is at one of three paths under `%LOCALAPPDATA%`: stable `Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState`, preview `Packages\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState`, unpackaged `Microsoft\Windows Terminal` (learn.microsoft.com/windows/terminal/install). The current Windows Terminal writes plain JSON; `JSON.parse` read this machine's file.
- In xterm.js 6.0.0, setting `terminal.options.fontSize` after `open()` re-measures the cells, and `FitAddon.fit()` then changes the row count: a panel showed 10 rows at 16 px and 8 rows at 20 px with no reopen. The typings do not document the re-measure; this was observed in the app.

## Implication

Convert Windows Terminal sizes from points before passing them to xterm.js. To verify detection in a dev build, launch with `LOCALAPPDATA` pointing at a fixture directory: the Host reads it through `Config`, and the dev build writes Host logs to `dia.log` in the working directory, not to the app's stdout.
