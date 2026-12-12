---
status: accepted
date: 2026-12-12
decision-makers: William Pei
---

# `dia-thread-scripts` runs a project's setup and teardown scripts, configured in dia settings

## Context and Problem Statement

A new thread's worktree has no installed dependencies or running services, and an archived thread can leave containers and dev servers running that hold files in its worktree. t3code (`.repos/t3code/packages/contracts/src/t3ProjectFile.ts`) runs one setup script after creating a worktree, configured in a checked-in `t3.json`, and has no script that runs before a worktree is removed. How does dia run per-project scripts at a thread's start and end?

## Decision Drivers

* Scripts run without the user watching, and a blocking failure reaches the user as a failed thread.
* The user chooses, per script, whether it runs only in worktree threads.
* An agent cannot change what dia runs at teardown without the user's approval.
* A script's processes do not keep files open in a worktree dia is about to remove.

## Considered Options

* Scripts in dia settings, per project, with agent tools that ask for approval
* A checked-in scripts file in the repository
* Both, with dia settings overriding the file

## Decision Outcome

Chosen option: "Scripts in dia settings, per project, with agent tools that ask for approval", because a checked-in file is editable by an agent through the checkout, and dia would then run the edited command at teardown (user decision, 2026-12-12).

| Rule | Value |
| --- | --- |
| Configuration | An ordered list per project in `<dataDir>/settings.json`, edited on Settings › Projects. Each script has a name, a command, `worktreeOnly`, and one trigger: `BlockingSetup { onFailure: 'Stop' \| 'Continue' }`, `AsyncSetup`, `Teardown` or `ManualOnly` |
| Setup | Runs on `directoryCreated` (ADR-0103) in list order. Blocking scripts hold the thread's turns with `holdRun`; a `Stop` failure skips the rest and holds the run as failed, with Retry and Send anyway |
| Teardown | Runs on `ending`, after the run's script processes are stopped, in list order, each with a 2-minute timeout; a failure does not stop the rest |
| Output | Automatic runs are headless child processes; each batch is a transcript item (ADR-0102) whose output is kept in the plugin's `data.db` |
| Manual runs | Every script has a Run button that opens a `dia-terminals` terminal in the thread's directory |
| Environment | `DIA_PROJECT_ROOT`, `DIA_THREAD_ID`, and `DIA_WORKTREE_PATH` in worktree threads |
| Agent tools | `get_thread_scripts`; `set_thread_scripts` saves only after `Tools.requestApproval` (ADR-0085) shows the list before and after |

The design is `docs/designs/thread-scripts.md`, section "4. `dia-thread-scripts`".

### Consequences

* Good, because teardown runs before the worktree is removed, which t3code does not do.
* Good, because a script can run in project-checkout threads as well as worktree threads.
* Bad, because the scripts are not shared through the repository; each machine configures them.
* Bad, because a Windows process that outlives its script's shell is not stopped (`docs/reasoning/2026-12-12-script-process-kill-limits.md`).

## Pros and Cons of the Options

### A checked-in scripts file

* Good, because everyone who clones the repository gets the scripts.
* Bad, because an agent can change the teardown command in its worktree without approval.

### Both, with dia settings overriding the file

* Bad, because it has the checked-in file's approval problem and the most code.
