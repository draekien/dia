---
name: implement-task
description: "Takes a dia task from request to open PR: understand it, design it with module-design, implement and test it on a feature branch, verify it in the real app, then raise the PR through the simplify, code-review and proof gate."
argument-hint: "[task-description-or-issue]"
disable-model-invocation: true
---

# Implement a dia task end to end

Run the phases below in order. Each phase ends on a completion criterion; do not start the next phase until it is met.

**Resume** before starting: if this task already has a branch, a spec under `docs/designs/`, commits or an open PR, tell the user which phase you infer the task is in and why, and wait for their confirmation before skipping **Understand** or **Design**. Their completion criteria are user confirmations, which leave no artifact to check.

## Understand

Read the task source in full: the argument, a linked GitHub issue (`gh issue view`), a Linear issue, or a task file under `.draekien/break-down-prd/`. Then read what governs the area it touches: the ADR index `docs/adr/README.md` and the reasoning index `docs/REASONING.md`, and every entry for that area. Read the code the task will change.

Write down, and confirm with the user:

- **Scope** — what changes and what explicitly does not.
- **Success criteria** — each one observable in a test or in the running app, so `verify-in-app` can prove it later. "Closing a worktree pane removes the worktree directory" is a criterion; "worktrees work better" is not.
- **User journey** — for a change the user sees or operates, the steps the user takes from the moment they need the feature until their goal is met. Read `PRODUCT.md` for who the user is and how they work in dia, and start the journey where the user actually is: someone who returns to an agent only when it needs them starts from a notification or a sidebar row, not from the new screen. For each step, record where the user is in the app, the action they take, and the information they need on screen to choose that action; information the user would have to find elsewhere is a gap the UI must close. "From the OS notification, the user opens the decision queue, sees the objective the decision belongs to and its options, and accepts one without opening the agent's tab" is a journey; "the user reviews decisions" is not. Record "no user-facing surface" instead when the change has none.
- **Runtime effect** — whether the change alters what the app does at runtime. A change to docs, skills or CI config does not; **Verify** is then skipped.
- **Conflicts** — any ADR the task would contradict. Raise it with the user before designing; if they agree to change course, **Design** writes a new ADR or supersedes the old one.
- **Stacking** — whether the task splits into two or more PRs that each build on the PR below (an ADR PR, then the PR that implements it), and their order from the bottom. Such a task is a stacked task.

Put open decisions to the user one at a time with options and a recommendation, using the `get-aligned` skill (`/plugin install productivity-skills@draekien-skills`, or `npx skills add draekien/skills --skill "get-aligned"`).

Completion criterion: the user has confirmed the scope, the success criteria, the user journey, the runtime effect and the stacking, and no open decision remains.

## Branch

1. Run `git fetch origin`.
2. If `git status --porcelain` prints anything, stop and ask the user what to do with those changes; `git switch -c` would carry them onto the new branch.
3. Name the branch `<type>/<slug>`, where `<type>` is the conventional-commit type of the change (`feat/lazy-plugin-loading`, `fix/reattach-unregistered-worktree`), and create it:
   - Not a stacked task: run `git switch -c <type>/<slug> origin/main`.
   - A stacked task: do not run `git switch -c`. Create only the branch for the next PR of the stack with the `gh stack` extension: `gh stack init <branch>` when no stack exists yet, otherwise `gh stack add <branch>` from the top branch of the stack. A branch's parent branch is the branch directly below it in the stack, or `main` for the bottom branch. Read `gh stack <command> --help` or the [gh-stack README](https://github.com/github/gh-stack) for each command's flags before running it.

Completion criterion: `git branch --show-current` prints the new branch, before the design spec or any code is written.

## Design

Invoke the `module-design` skill in `design` mode on the module the task creates or changes (`/plugin install software-design-skills@draekien-skills`, or `npx skills add draekien/skills --skill "module-design"`). Hand it the scope, success criteria and user journey from **Understand** so it does not interview for them again; the UI it specifies shows each step's information where that step happens. A change confined to one method or class runs `module-design` at that scope, and its spec stays in chat.

Completion criterion: `module-design` has finished its rounds, the user has replied at its gate, and the spec is written to `docs/designs/` (or held in chat at method or class scope).

## Implement

For a bug fix, first write the reproducing test under **Test**, run it, and record that it fails; the PR reports it as red before the change.

Build the design as specified. Where the code shows the spec is wrong, stop, update the spec, and tell the user what changed and why; the PR body cites the spec, so it must match the code.

Invoke the skills the root `CLAUDE.md` mandatory-skill table requires before each edit it covers. Commit in small steps with conventional-commit messages.

Completion criterion: every part of the spec is implemented, and the diff contains nothing the spec does not call for except tests and `docs/reasoning/` entries.

## Design pass

Skip this phase when **Understand** recorded no user-facing surface.

Run these steps with the `impeccable` skill on each screen the change adds or alters, after the screen renders in the app:

1. Run `impeccable context --target <changed file>` once, and read `reference/craft-floor.md`.
2. Load and apply the `layout.md` playbook to the screen's spacing, grouping and hierarchy. Compare the screen with the existing screens of the same kind (for a settings page, the other pages under Settings) and read their computed spacing in the running app through `verify-in-app`'s `cdp-eval.mjs`, not from class names.
3. Load and apply the `clarify.md` playbook to every string the change adds: headings, notes, button labels, toasts and error messages. A button label names the result of the click ("Use default", not "Reset"); an error message states the cause and the fix.
4. Run `impeccable detect --json --scope layout` on the changed files.
5. Check the rendered screen in every state the change adds (loading, empty, error, populated) and at a window width of 800 px: no clipped text, no horizontal scroll, no control outside its container.
6. Fix each finding, then repeat steps 2–5 once on the fixed screen.

Record each finding with its before and after values (`gap-4` → `gap-8`, "Reset" → "Use default") for the PR body's "Design passes" table. Commit the fixes before **Verify**, so the proof shows the fixed screen.

Completion criterion: every changed screen has a layout and a clarify result (findings or "none"), `detect` reports no finding that was not fixed or recorded with its reason, and the record lists the states and the 800 px width as checked.

## Test

Invoke the `testing-principles` skill (`/plugin install quality-skills@draekien-skills`, or `npx skills add draekien/skills --skill "testing-principles"`) and write a test for each success criterion a test can observe.

Run `pnpm test` and `pnpm typecheck` (judge `pnpm typecheck` by its exit code, as the root `CLAUDE.md` states).

Completion criterion: every success criterion maps to a passing test or is listed for **Verify**; both commands exit 0.

## Verify

Skip this phase when **Understand** recorded no runtime effect.

Run the `verify-in-app` skill with the success criteria from **Understand**. Keep its proof record for the PR body.

Completion criterion: every success criterion has an observation from the running app, or an entry in the proof record's "Not exercised" list with its reason.

## Raise the PR

Run the `raise-pr` skill, passing `--base <parent-branch>` for a stacked task. It runs the `/simplify` and `/code-review medium --fix` passes, re-runs the checks, refreshes the proof if those passes changed runtime code, and opens the PR. For a change with no runtime effect, tell it that no app run was made. For a stacked task, `raise-pr` still creates each PR, because the PR body carries the proof and its media; `gh stack` only links the PRs. Once two or more of its PRs are open, run `gh stack submit --auto` to link them into a stack on GitHub: `gh stack sync` does not add a PR that `gh pr create` opened to a stack that already exists on GitHub, and reports `Stack on GitHub is up to date with <n> PRs` with the old count. Then return to **Branch** for the next PR of the stack, until every PR recorded under **Stacking** is open.

Completion criterion: the PR URL is reported to the user; for a stacked task, after the last PR of the stack is open and `gh stack submit --auto` has run, `gh stack view` lists every branch of the stack with its PR.

## Gotchas

- **Do not skip Design because the change looks small.** A small change still gets a design at method scope; that is the cheapest point to find a broken assumption.
- **Do not edit on `main`.** The spec `module-design` writes is a file change too.
- **Rebase and push stack branches only through `gh stack`.** After a commit to any branch of the stack other than the top branch, run `gh stack sync`, which rebases the branches above it and pushes them with a lease. A stack branch pushed with `git push` and then rebased by hand no longer descends from its remote tip: `git push` rejects it, and replacing the remote needs a force push. If that has happened, stop and ask the user before any force push.
- **Copying an existing component is not a design pass.** A section that reuses the layout and copy of `ProjectsFolder` in `plugins/dia-threads/projects-settings.tsx` still runs **Design pass**: the worktree folder section copied it and still had a page gap of 16 px where the other settings pages use 32 px, a cut-off path, and a "Reset" label that did not name its result.
- **Record what took effort to establish.** A root cause or library quirk found during the task goes in `docs/reasoning/` per the root `CLAUDE.md`, in the same branch.
