# A PowerShell `-Command` reports a native exit code only with an exit check on its own line

**Date:** 2026-12-12

## Context

`dia-thread-scripts` runs each thread script as `powershell.exe -NoLogo -NoProfile -Command <text>` on Windows (`plugins/dia-thread-scripts/runner.ts`, `scriptShell`), where `<text>` is an encoding line ([2026-12-12-powershell-pipe-output-encoding.md](2026-12-12-powershell-pipe-output-encoding.md)), the command and an exit check, one per line. A blocking setup script with `onFailure: Stop` must fail when its last command fails, and the transcript shows its exit code (`Setup failed: Install (exit 5)`). The design spec first proposed the wrapper `<command>; exit $LASTEXITCODE`.

## Reasoning / Learning

Exit code of `powershell.exe -NoLogo -NoProfile -Command`, measured on Windows PowerShell 5.1:

| Command | bare | `<c>; exit $LASTEXITCODE` | `& ([scriptblock]::Create($env:X))`, `. (…)` or `Invoke-Expression $env:X`, then the check | encoding line, newline, `<c>`, newline, check (used) |
| --- | --- | --- | --- | --- |
| `exit 3` | 3 | 3 | 3 | 3 |
| `cmd /c exit 5` | 1 | 5 | 0 | 5 |
| `Write-Error boom` | 1 | 0 | 0 | 1 |
| `cmd /c exit 4; Write-Output after` | 0 | 4 | 0 | 0 |
| `nosuchcommand` | 1 | 0 | 0 | 1 |
| `cmd /c exit 5 # note` | 1 | 1 | 0 | 5 |

The used column was re-measured with the encoding line before the command; all six rows are unchanged.

The check is `if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }`.

- `exit $LASTEXITCODE` alone reports 0 after a failed cmdlet, because a cmdlet does not set `$LASTEXITCODE`.
- Running the command through a script block or `Invoke-Expression` leaves `$?` true after a failure inside it.
- Joining the check with `;` puts it inside a trailing `#` comment of the command, which disables it; a newline does not.
- Cost: PowerShell prints the whole `-Command` text in the position line of a non-terminating error, so a `Write-Error` in the output also shows the encoding line and the check line.

`plugins/dia-thread-scripts/runner.test.ts` covers the native, cmdlet and trailing-comment rows.

## Implication

Keep the check on its own line after the command. Do not replace it with a script-block or `Invoke-Expression` runner to hide the check line from error output: that reports success for failed scripts.
