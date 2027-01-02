---
name: deliver
description: "Takes a dia task from request to merged PR: understand it, design it, implement it, polish its screens, optimise its performance, simplify and review it, prove it and raise the PR, babysit the PR until the user merges, then clean up. Runs gated or auto; set-default changes the defaults."
argument-hint: "[set-default] [--mode gated|auto] [--gated|--auto] [--babysit|--no-babysit] [--reviewer <name>] [--draft|--no-draft] [--worktree|--no-worktree] [--worktree-dir <path>] [task-description-or-issue]"
disable-model-invocation: true
metadata:
  generated-by: setup-deliver
---

# Deliver a task

Run the phases in order. Each ends on a completion criterion; do not start the next phase until it is met.

## Repository facts

- **Check commands** — `pnpm typecheck`, `pnpm lint` and `pnpm test`, run from the repository root. Judge `pnpm typecheck` by its exit code: an Effect warning exits 1 and does not print `error TS`.
- **Scratch directory** — `.deliver.local/` at the repository root, git-ignored by the `*.local*` rule in `.gitignore`. Every before-state capture, capture script and backup copy goes here. `verify-in-app` keeps its own run files in `~/dia-verify/<checkout folder name>`, outside the repository.
- **Base branch** — `main` (`origin/main`), the branch every task branch starts from. A stacked task's branch starts from the branch below it in the stack instead.
- **Red worktree** — `../<checkout folder name>-red`, a temporary detached worktree of `origin/main` used to run a new test against the old code.
- **Host** — GitHub, `draekien/dia`. `gh` is authenticated. The `Protect Default` ruleset on `main` allows only squash merges and requires no status check and no approving review. The repository deletes a branch when its PR merges.

## Settings

Resolve every setting before **Resume**. A flag on this invocation wins; otherwise the value in `.draekien/.skillsrc`; otherwise the fallback. Read each stored value with `uv run .agents/skills/deliver/scripts/skillsrc.py --config .draekien/.skillsrc --skill deliver get <key> --default <fallback>`. If the script exits non-zero, stop and quote its message; never fall back silently.

| Key | Fallback | Flags |
| --- | --- | --- |
| `defaultMode` | `gated` | `--mode gated`, `--mode auto`, `--gated`, `--auto` |
| `pr.babysit` | `true` | `--babysit`, `--no-babysit` |
| `pr.reviewer` | `""` (request no reviewer) | `--reviewer <name>` |
| `pr.draft` | `false` | `--draft`, `--no-draft` |
| `worktree.enabled` | `false` | `--worktree`, `--no-worktree` |
| `worktree.dir` | `../dia-worktrees` | `--worktree-dir <path>` |

`--<mode>` is shorthand for `--mode <mode>`. Two flags that set the same key to different values, or a mode other than `gated` or `auto`, stop the run: name the conflict and ask which the user meant.

## Modes

- **gated** — when a phase meets its completion criterion, report what it produced and wait for the user to say continue before starting the next phase.
- **auto** — start the next phase as soon as the current one meets its completion criterion. Stop only where a phase needs the user — confirming scope, a business decision, a review comment that turns on one, any other completion criterion that is a user confirmation, and the merge — and at the stops **Settings** and **Resume** name.

A phase that ends the turn ends the run in both modes; the next invocation resumes it.

## Set defaults

`/deliver set-default` followed by flags from the **Settings** table writes each flag's value as the stored default, and runs no phase. The typed command is the user's confirmation; write without asking again. If `.draekien/` does not exist, confirm creating it first. `--reviewer ""` stores the empty string, which requests no reviewer.

Write strings as they are and booleans with `--json`:

```text
uv run .agents/skills/deliver/scripts/skillsrc.py --config .draekien/.skillsrc --skill deliver set defaultMode auto
uv run .agents/skills/deliver/scripts/skillsrc.py --config .draekien/.skillsrc --skill deliver set pr.draft true --json
```

With no flags, report every setting's resolved value and where it came from, and change nothing: read each key with `--default __unset__` first — that output means the fallback applies — and stored otherwise.

Completion criterion: every flag given is stored and read back with the value given, or, with no flags, every key in **Settings** is reported.

## Resume

If this task already has a branch, a spec under `docs/designs/`, commits or an open PR, tell the user which phase you infer it is in and why, and wait for their confirmation before skipping **Understand** or **Design** — their completion criteria are user confirmations, which leave no artefact to check. If the task has an open PR, resume at **Babysit**; once the host reports it merged, resume at **Clean up**.

**Missing provider**: if a skill this file calls is not available in your session, stop and give the user its install routes; never do its work from memory. A phase that names what to do without its provider follows that instead.

## Understand

Read the task source in full: the argument, a GitHub issue (`gh issue view <n> --repo draekien/dia --comments`), a Linear issue, or a task file under `.draekien/break-down-prd/`. Then read what governs the area it touches: the ADR index `docs/adr/README.md`, the reasoning index `docs/REASONING.md`, and every entry for that area. Read the code the task will change.

Write down, and confirm with the user:

- **Scope** — what changes and what explicitly does not.
- **Success criteria** — each one observable in a test or in the running app, so `verify-in-app` can prove it later. "Closing a worktree pane removes the worktree directory" is a criterion; "worktrees work better" is not.
- **User journey** — for a change the user sees or operates, the steps the user takes from the moment they need the feature until their goal is met. Read `PRODUCT.md` for who the user is and how they work in dia, and start the journey where the user actually is: someone who returns to an agent only when it needs them starts from a notification or a sidebar row, not from the new screen. For each step, record where the user is in the app, the action they take, and the information they need on screen to choose that action; information the user would have to find elsewhere is a gap the UI must close. "From the OS notification, the user opens the decision queue, sees the objective the decision belongs to and its options, and accepts one without opening the agent's tab" is a journey; "the user reviews decisions" is not. Record "no user-facing surface" instead when the change has none.
- **Runtime effect** — whether the change alters what the app does at runtime. A change to docs, skills or CI config does not; **Prove** then makes no app run.
- **Conflicts** — any ADR the task would contradict. Raise it with the user before designing; if they agree to change course, **Design** writes a new ADR or supersedes the old one.
- **Stacking** — whether the task splits into two or more PRs that each build on the PR below (an ADR PR, then the PR that implements it), and their order from the bottom. Such a task is a stacked task.
- **Interfaces** — every interface the task adds or changes that code outside its module calls: exported functions and types, plugin API exports, RPCs, slots. Name each one and the PR that delivers it, and state that **Design** runs `module-design` on them. "`fillSlot` accepts a priority (PR 2)" is an entry; "the slot code" is not. Record "no interface change" instead when the task has none.

Put every business decision — one that depends on how the user wants the product to work, which no repository source settles — to the user one at a time, with options and a recommendation, through the `get-aligned` skill (`/plugin install productivity-skills@draekien-skills`, or `npx skills add draekien/skills --skill "get-aligned"`). Technical decisions are yours.

**Capture the before state.** When a success criterion changes what a screen shows or a value the app reports, run `verify-in-app` on the unchanged code now, and copy its screenshots and values into `.deliver.local/before/`. `verify-in-app` deletes `~/dia-verify/<checkout folder name>` at the start of every run, so the before state survives only in the **scratch directory**. Skip this for a change with no runtime effect or no before state (a new screen).

Completion criterion: the user has confirmed the scope (in and out), the success criteria, each observable in a test or the running app, the user journey, the runtime effect, the stacking and the interfaces; no business decision is open; and `.deliver.local/before/` holds the before state, or the before state is recorded as not applicable with the reason.

## Design

Before writing any file, put the work on the task branch. If the task already has one, check it out. Otherwise:

1. Record the branch this checkout is on (`git branch --show-current`); **Clean up** switches back to it.
2. Run `git fetch origin`.
3. If `git status --porcelain` prints anything, stop and ask the user what to do with those changes; `git switch -c` would carry them onto the new branch.
4. Name the branch `<type>/<slug>`, where `<type>` is the conventional-commit type of the change (`feat/lazy-plugin-loading`, `fix/reattach-unregistered-worktree`), and create it:
   - Not a stacked task: `git switch -c <type>/<slug> origin/main`.
   - A stacked task: create only the branch for the next PR of the stack with the `gh stack` extension: `gh stack init <branch>` when no stack exists yet, otherwise `gh stack add <branch>` from the top branch of the stack. Read `gh stack <command> --help` or the [gh-stack README](https://github.com/github/gh-stack) for each command's flags before running it.

With `worktree.enabled` true, the task branch — new or existing — lives in the worktree at `<worktree.dir>/<branch name>`, with `worktree.dir` relative to the repository root: create it with `git worktree add <worktree.dir>/<branch name> -b <branch name> origin/main` when it does not exist, and work there.

Invoke the `module-design` skill in `design` mode on the modules that own the interfaces recorded in **Understand**, or on the module the task changes when it records no interface change (`/plugin install software-design-skills@draekien-skills`, or `npx skills add draekien/skills --skill "module-design"`). Hand it the scope, success criteria, user journey and interfaces from **Understand** so it does not interview for them again; the UI it specifies shows each step's information where that step happens. A change confined to one method or class runs `module-design` at that scope, and its spec stays in chat. An ADR conflict the user agreed to resolve gets its ADR here, from `docs/adr/template.md`, as the root `CLAUDE.md` states.

For a stacked task, one `module-design` run on the bottom PR covers the interfaces of every PR in the stack, because a lower PR's interface has to serve the PRs above it. Before starting each later PR, compare its interfaces with the spec. If they match, do not run `module-design` again; if one has to change, run `module-design` in `refine` mode on the spec.

**Run what the spec claims before its gate.** `module-design` rounds read the draft; they do not compile it. In the **scratch directory**, compile every new or changed signature with `pnpm exec tsc --noEmit -p <scratch tsconfig>`, where the scratch `tsconfig.json` extends the root one that will cover the code (`tsconfig.web.json` for a renderer API), sets `"composite": false` and lists only the scratch file in `include`. Give each signature one correct call and one call that must be refused, marked `// @ts-expect-error`. Where the spec states an order, a failure or a cancellation rule for concurrent code, run a prototype of that rule. Correct the draft where a result contradicts it, and show the results at the gate with the draft.

Completion criterion: `git branch --show-current` prints the task branch before the spec or any code is written, `module-design` has finished its rounds, every new or changed signature has compiled, the user has replied at its gate, the spec covers every success criterion and every recorded interface, and it is written to `docs/designs/` (or held in chat at method or class scope).

## Implement

Invoke the skills the root `CLAUDE.md` "Mandatory skill invocation" table requires before each edit it covers, and those `.claude/rules/ui.md` adds for UI work. Follow the root `CLAUDE.md` "Coding" section.

Work red-green-refactor under the `testing-principles` skill (`/plugin install quality-skills@draekien-skills`, or `npx skills add draekien/skills --skill "testing-principles"`): write a test for each success criterion a test can observe, watch it fail, make it pass, then refactor. Tests sit beside the code they cover as `<name>.test.ts`.

**Show the test catches the defect.** Run each new test against the old code in the **red worktree**, and expect it to fail:

```sh
git worktree add --detach ../<checkout folder name>-red origin/main
cp <test file> ../<checkout folder name>-red/<test file>
pnpm -C ../<checkout folder name>-red install --frozen-lockfile --prefer-offline
pnpm -C ../<checkout folder name>-red exec vitest run <test file>
git worktree remove --force ../<checkout folder name>-red
```

A bug fix runs this before the fix is written. A test for code with no old version fails on its missing import; record that instead. Record each red result for the PR body.

Build the design as specified. Where the code shows the spec is wrong, stop, update the spec, and tell the user what changed and why; the PR body cites the spec, so it must match the code. When the correction adds or changes an interface, make it by running `module-design` in `refine` mode with `--effort low` on the spec, and continue once the user has replied at its gate. Commit in small steps with conventional-commit messages. A root cause or library quirk found during the task goes in `docs/reasoning/`, in the same branch, as the root `CLAUDE.md` states.

Run the **check commands**.

Completion criterion: every part of the spec is implemented; the diff contains nothing the spec does not call for except tests and `docs/reasoning/` entries; every new test has a recorded red result on the old code; every success criterion maps to a passing test or is listed for **Prove**; and the **check commands** exit 0.

## Polish the screens

Run this phase when **Understand** recorded a user-facing surface; skip it when it recorded "no user-facing surface".

Run these steps with the `impeccable` skill (`/plugin marketplace add pbakaus/impeccable`, then `/plugin install impeccable@impeccable`) on each screen the change adds or alters, after the screen renders in the app:

1. Run `impeccable context --target <changed file>` once, and read `reference/craft-floor.md`.
2. Load and apply the `layout.md` playbook to the screen's spacing, grouping and hierarchy. Compare the screen with the existing screens of the same kind (for a settings page, the other pages under Settings) and read their computed spacing in the running app through `verify-in-app`'s `cdp-eval.mjs`, not from class names.
3. Load and apply the `clarify.md` playbook to every string the change adds: headings, notes, button labels, toasts and error messages. A button label names the result of the click ("Use default", not "Reset"); an error message states the cause and the fix.
4. Run `impeccable detect --json --scope layout` on the changed files.
5. Check the rendered screen in every state the change adds (loading, empty, error, populated) and at a window width of 800 px: no clipped text, no horizontal scroll, no control outside its container.
6. Fix each finding, then repeat steps 2–5 once on the fixed screen.

Record each finding with its before and after values (`gap-4` → `gap-8`, "Reset" → "Use default") for the PR body's "Design passes" table. Commit the fixes and run the **check commands**.

Completion criterion: every changed screen has a layout and a clarify result (findings or "none"), `detect` reports no finding that was not fixed or recorded with its reason, the record lists the states and the 800 px width as checked, and the **check commands** exit 0 on the committed head.

## Optimise performance

Run this phase when **Understand** recorded a runtime effect; skip it otherwise.

1. **List the hot paths.** From `git diff origin/main...HEAD`, list each changed code path that runs at app startup, on every render, on every user interaction, on every agent event or stream message, or on every RPC call. A path that runs once per settings save is not hot. If the list is empty, record "no hot path" with the paths you checked, and end the phase.
2. **Measure each hot path before changing it**, with input at the size a long-running user reaches (a thread with 5,000 events, 50 open threads), not the size a test fixture uses:
   - **Renderer** — load and apply the `impeccable` skill's `optimize.md` playbook to the changed screens. Measure in the running app through `verify-in-app`'s `cdp-eval.mjs`: the time from the interaction to the next paint, long tasks over 50 ms, and how many times the changed component renders per interaction.
   - **Host and plugins** — time the path with `vitest bench` or a script in the **scratch directory**: RPC round-trip time, time per event processed, query time, and startup time added. Check that the work per item does not grow with the number of items already processed.
3. **Fix only what the measurement shows is slow**: an interaction over 100 ms, a long task over 50 ms, a render that repeats with unchanged props, work per item that grows with the item count, or an RPC call repeated where one would do. Leave a path that measures under these limits unchanged.
4. Measure each fixed path again with the same input, commit the fixes, and run the **check commands**.

Record each hot path with its before and after values (`thread open, 5,000 events: 420 ms` → `90 ms`), or "under limits" with its measured value, for the PR body's "Performance pass" line.

Completion criterion: every hot path in the diff has a measured value on the committed head, each value over a limit in step 3 is fixed or recorded with the reason it was not, and the **check commands** exit 0 on the committed head; or the phase is recorded as skipped (no runtime effect) or as "no hot path" with the paths checked.

## Simplify and review

Run the `raise-pr` skill, passing `--base <parent-branch>` for a stacked task. It covers this phase and **Prove** in one run: `/simplify`, then `/code-review medium --fix`, then the **check commands**, then the proof through `verify-in-app`, then `gh pr create`. Do not run its steps separately. Before it runs, give it:

- the red results from **Implement**, the "Design passes" record from **Polish the screens** and the "Performance pass" record from **Optimise performance**;
- the files in `.deliver.local/before/`, to copy into the proof record's media directory after `verify-in-app` has run, so the body shows before and after side by side;
- for a change with no runtime effect, that no app run is made;
- `pr.draft` and `pr.reviewer`, applied as **Prove** states.

Triage every finding from `/simplify` and `/code-review` with one rule: fix it, or skip it with a stated reason — it needs a decision reserved for the user, it contradicts a repository rule or the agreed spec, or it costs more than it saves. Never skip a correctness finding on cost; a fixed correctness finding gets a test that fails without the fix.

Completion criterion: every finding is applied or recorded with the reason it was not, and the **check commands** pass on the committed head.

## Prove

`raise-pr`, started in **Simplify and review**, produces the proof with `verify-in-app` and opens the PR. Check its output against this phase.

Proof is evidence a reviewer can check without re-running the change. Quote counts, exit codes and observed values; show visible behaviour as a screenshot or recording; list every affected behaviour the proof did not exercise under **Not covered**.

The PR body follows `.agents/skills/raise-pr/assets/pr-body.md`, and the title is a conventional commit, as the root `CLAUDE.md` "Conventions" requires. With `pr.draft` true, `raise-pr` adds `--draft` to `gh pr create`. When `pr.reviewer` is set, run `gh pr edit <n> --add-reviewer <pr.reviewer>` with the handle exactly as stored. For a task from a `.draekien/break-down-prd/` file, tick its line from `- [ ]` to `- [x]` in a commit on the branch before the PR opens, so the merge marks it done.

For a stacked task, once two or more of its PRs are open, run `gh stack submit --auto` to link them on GitHub: `gh stack sync` does not add a PR that `gh pr create` opened to a stack that already exists, and reports `Stack on GitHub is up to date with <n> PRs` with the old count. Then return to **Design** for the next PR of the stack, until every PR recorded under **Stacking** is open.

Completion criterion: the PR is open, in the draft state `pr.draft` names, with a review requested from `pr.reviewer` when it is set; its body shows the proof, the before state when one was captured, the red results, the performance pass, the check results, the unapplied review findings and the **Not covered** list; and for a stacked task `gh stack view` lists every branch of the stack with its PR.

## Babysit

With `pr.babysit` false, report the PR and end the turn; the user re-invokes `deliver` after merging, and the run resumes at **Clean up**.

Wait with background commands that exit when something changes, as [references/babysit.md](references/babysit.md) describes; read it on entering this phase. When the session offers no background commands, PR watch or wake-up, report the PR's state and end the turn; the user re-invokes `deliver` to resume here.

Never merge, approve or close the PR. Respond to each event:

- **A check fails on code the branch changed** → fix it and push.
- **A check fails on code the branch did not touch** → report the check and its failure to the user.
- **A technical review comment you agree with** → fix it, push, reply with the commit, and resolve the thread.
- **A review comment you disagree with** → reply with your reasoning and leave the thread open.
- **A review comment that turns on a business decision** → pause and put the decision to the user.
- **The PR conflicts with the base branch** → run `git fetch origin` and `git merge origin/main` (`gh stack sync` for a stacked task), resolve the conflicts, run the **check commands**, and push. Merging needs no force push; the squash merge drops the merge commit.
- **The PR is closed without merging** → report it to the user and end the run; run no **Clean up**.

Completion criterion: the host reports the PR merged, the host reports it closed without merging and the user has been told, or `pr.babysit` is false and the user has the PR link.

## Clean up

Start only after `gh pr view <n> --json state,mergedAt` shows `"state":"MERGED"`. Remove or confirm each item, and run the command that proves it:

| Item | Action | Proof |
| --- | --- | --- |
| Scratch directory | `rm -rf .deliver.local` | `git status --porcelain --ignored .deliver.local` prints nothing |
| Proof media | the "Clean up" section of `verify-in-app` (`raise-pr` runs it after upload; run it again if the directory remains) | `ls ~/dia-verify/<checkout folder name>` reports no such file |
| Red worktree | `git worktree remove --force ../<checkout folder name>-red` if listed | `git worktree list` has no `-red` entry |
| Worktree | with `worktree.enabled` true, `git worktree remove <worktree.dir>/<branch name>` from the repository root | `git worktree list` has no entry for it |
| Local branch | `git switch <branch recorded in Design>`, then the `prune-local-branches` skill (`/plugin install version-control-skills@draekien-skills`, or `npx skills add draekien/skills --skill "prune-local-branches"`); without it, `git branch -D <branch name>` | `git branch --list <branch name>` prints nothing |
| Remote branch | `git fetch --prune origin`; only if still listed, `git push origin --delete <branch name>` | `git ls-remote --heads origin <branch name>` prints nothing |
| Issue | GitHub: `Closes #<n>` closes it on merge, else `gh issue close <n> --repo draekien/dia`. Linear: set its state to Done. Task file: ticked in **Prove** | `gh issue view <n> --repo draekien/dia --json state` shows `CLOSED`; the Linear issue shows Done |

Report each item with its result.

Completion criterion: the **scratch directory**'s contents, proof media, the red worktree, the worktree at `<worktree.dir>/<branch name>`, the local branch and the remote branch are each removed or confirmed absent, the issue is in its done state, and each item's result is reported to the user.

## Gotchas

- **Do not skip Design because the change looks small.** A small change still gets a design at method scope; that is the cheapest point to find a broken assumption.
- **Do not edit on `main` or on the dia thread branch.** The spec `module-design` writes is a file change too.
- **dia created this checkout's worktree; do not remove it.** A session dia starts runs in a worktree under `F:/Dev/.worktrees/` on a `dia/<name>` branch. **Clean up** removes only a worktree `deliver` created.
- **The host deletes merged branches.** `git push origin --delete` after a merge fails with `remote ref does not exist`; check with `git ls-remote` first.
- **A squash-merged branch is not merged by ancestry.** `git branch -d` refuses it; use `prune-local-branches` or `git branch -D` once the PR shows `MERGED`.
- **Rebase and push stack branches only through `gh stack`.** After a commit to any branch of the stack other than the top branch, run `gh stack sync`, which rebases the branches above it and pushes them with a lease. A stack branch rebased by hand no longer descends from its remote tip, and replacing the remote needs a force push. If that has happened, stop and ask the user before any force push.
- **Copying an existing component is not a design pass.** A section that reuses the layout and copy of `ProjectsFolder` in `plugins/dia-threads/projects-settings.tsx` still runs **Polish the screens**: the worktree folder section copied it and still had a page gap of 16 px where the other settings pages use 32 px, a cut-off path, and a "Reset" label that did not name its result.
- **No status check is required.** The ruleset lets the user merge while `ci` is still running or failing; **Babysit** still waits for `ci` and fixes a failure the branch caused.
