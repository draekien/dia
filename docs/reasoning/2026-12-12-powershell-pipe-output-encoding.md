# Windows PowerShell writes to a pipe in the console OEM code page

**Date:** 2026-12-12

## Context

`dia-thread-scripts` reads a thread script's stdout and stderr through a pipe and decodes them as UTF-8 (`plugins/dia-thread-scripts/runner.ts`, `Stream.decodeText()`). On Windows, non-ASCII text from a script showed as `caf�` (draekien/dia#397).

## Reasoning / Learning

Bytes received for `powershell.exe -NoLogo -NoProfile -Command <text>`, Windows PowerShell 5.1, console code page 850, spawned from node with `windowsHide: true`. "Prefix" is the line `[Console]::OutputEncoding = [Text.Encoding]::UTF8` before the command.

| Command | without prefix | with prefix |
| --- | --- | --- |
| `Write-Output 'café'` (stdout) | `63 61 66 82` | `63 61 66 c3 a9` |
| `[Console]::Error.WriteLine('café')` (stderr) | `63 61 66 82` | `63 61 66 c3 a9` |
| `cmd /c echo café` | `63 61 66 82` | `63 61 66 c3 a9` |
| `python -c "print('café')"` | `63 61 66 e9` | `63 61 66 e9` |

- `0x82` is `é` in code page 850, so PowerShell and the console programs it starts write the console OEM code page to a pipe.
- With the prefix, a console program started by the script also writes UTF-8. This was observed, and the mechanism was not verified. It is probably a change to the console output code page.
- Python writes to a pipe in the ANSI code page (`0xe9` is `é` in 1252), which ignores the console code page. Such programs still show garbled text.
- `[Text.Encoding]::UTF8` has a BOM preamble, and the bytes above contain no BOM.
- The Effect spawner passes `windowsHide: options.windowsHide ?? !detached`, and the runner never passes `detached`, so PowerShell always has a hidden console. A PowerShell started with `detached: true` (no console) wrote no output on this machine, with or without the prefix, so that case was not measured.
- A script whose first line is a `using` statement does not parse with the prefix before it. `using namespace System.Text`, then `Write-Output 'x'`, exits 0 without the prefix and exits 1 with `At line:2 char:1` with it. PowerShell requires `using` before every other statement. A script that needs `using` can go in a `.ps1` file that the command runs. A leading `param($x = 1)` block is read as a command: it prints `param : The term 'param' is not recognized…` and the rest of the script runs.
- Error positions count the prefix as line 1, so an error on the script's first line reports `At line:2 char:1`.
- The runner decodes stdout and stderr separately and then merges the text. Decoding the merged bytes (`handle.all`) can join the first byte of a UTF-8 character at the end of a stdout chunk to the next stderr chunk, which breaks both into U+FFFD.
- Decoding with the OEM code page instead would need the code page looked up in the host, and would mis-decode a program that writes UTF-8.
- Stdin has the same OEM code page problem: see [2026-12-12-restart-manager-misses-current-directory.md](2026-12-12-restart-manager-misses-current-directory.md).

## Implication

Keep the prefix on its own line before the command, as `scriptShell` does. The exit check after the command still reports the command's result: see [2026-12-12-powershell-command-exit-code.md](2026-12-12-powershell-command-exit-code.md). Do not decode script output with the OEM code page.
