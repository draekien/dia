# Restart Manager does not report a process whose current directory is the folder

**Date:** 2026-12-12

## Context

Delete files on a `Leftover` worktree fails on Windows while a process holds the folder (`docs/designs/worktree-lock-holders.md`). dia lists those processes in `plugins/dia-worktrees/lock-holders.ps1`. The first plan used only Restart Manager (`rstrtmgr.dll`). A probe on 2026-12-12 (Windows 11, PowerShell 5.1) started three Node processes: one with its current directory in a folder, one with a file in it open, and one running an executable copied into it.

## Reasoning / Learning

| Registered with `RmRegisterResources` | `RmGetList` result |
| --- | --- |
| the folder itself | `ERROR_ACCESS_DENIED` (5): Restart Manager accepts file paths only |
| a file in the folder whose current directory a process holds | no process |
| a file a process has open | that process |
| an executable a process runs | that process |

A process whose current directory is the folder keeps Windows from deleting the folder, but holds no file in it, so Restart Manager does not report it. That is the case PR 1 reproduced: a shell or `node` started in the worktree.

The current directory is read from each process's memory instead: `NtQueryInformationProcess(ProcessBasicInformation)` gives the PEB address; the pointer at PEB + 0x20 is `RTL_USER_PROCESS_PARAMETERS`; the `UNICODE_STRING` at + 0x38 is the current directory (length at 0, buffer pointer at + 8). These are x64 offsets, undocumented by Microsoft. The process is opened with `PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ` (`0x1000 | 0x0010`); WOW64 processes are skipped. The probe read 125 of 252 processes in 55 ms and found the holder.

Other findings from the same work:

- Under `-EncodedCommand`, PowerShell 5.1 decodes stdin with the OEM code page (cp850 on the probe machine) and writes stderr as CLIXML. dia sends the input as base64 of UTF-8, keeps the script ASCII only, and reads only stdout.
- A whole script passed through `-EncodedCommand` fails with `ENAMETOOLONG` above about 12,000 characters, so dia passes a fixed bootstrap that runs the script from stdin.
- `WaitForSingleObject` on a process handle opened without `SYNCHRONIZE` (`0x00100000`) returns at once with a failure, so `end` reported `The process did not exit` for a process it had ended.
- `QueryFullProcessImageName` returns the path with links resolved; `process.execPath` may not be (`...\nvs\default\node.exe`). dia counts a child as part of dia when its image path equals the main process's image path, both read with `QueryFullProcessImageName`.

## Implication

Use both methods. A lookup that uses only Restart Manager reports "no program" for the most common holder, a terminal or agent started in the worktree.
