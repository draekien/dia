# Updating dia's shipped meta skills in an existing meta repo

Issue: draekien/dia#313. Stacked on #372 (`feat/folder-plugin-renderer-entries`).

Last verified against: commit `b4dde336`, 2026-12-08. Implementation runs the `effect-ts`, `module-design` and `testing-principles` skills (root `CLAUDE.md`).

## Success criteria

1. A meta repo whose `plugin/skills/building-dia-plugins/SKILL.md` equals the base gets the new shipped copy at the next dia start, in a commit authored by `dia`.
2. A meta repo where the user edited lines that dia did not change gets a file with the user's edits and the new shipped lines, committed by `dia`.
3. When the user and dia changed the same lines, dia starts one Creator thread whose first message names the skill file and contains the base, the user's copy and the shipped copy. The meta repo's branch is unchanged until the user merges the thread.
4. A second dia start with the same or a newer shipped copy, while the conflict's thread is unmerged, opens no second thread and makes no commit.
5. A meta repo whose file already equals the shipped copy gets no commit and no thread.

"Base" is defined in Part 2. Every text below is normalised to `\n` line endings before it is compared or merged, so a copy that differs from the shipped text only in `\r\n` is up to date and is not rewritten. A merged file dia commits is written with `\n`.

## Part 1: `Git.mergeText` and `Git.fileAt`

`Git` (`src/host/services/git-seam.ts`) gains two methods:

```ts
/**
 * Merges the changes from `base` to `theirs` into `ours`, as `git merge-file -p` does, and
 * returns the merged text. Does not read or write a repository.
 */
readonly mergeText: (texts: {
  readonly ours: string
  readonly base: string
  readonly theirs: string
}) => Effect.Effect<TextMerge, GitError>
/** The content of `path` at commit `rev` in `cwd`, or `None` when that commit has no such file. */
readonly fileAt: (cwd: string, rev: string, path: string) => Effect.Effect<Option.Option<string>, GitError>
```

`git-seam.ts` defines the result, each with JSDoc, and `src/host/plugin-api.ts` exports all three so plugins import them from `@dia/plugin`:

```ts
/** {@link Git.mergeText} merged without conflicts; `text` is the merged file. */
export const TextMergeClean = Schema.TaggedStruct('TextMergeClean', { text: Schema.String })
/** {@link Git.mergeText} found `conflicts` conflicting hunks (at most 127); `text` holds git's markers. */
export const TextMergeConflicted = Schema.TaggedStruct('TextMergeConflicted', {
  text: Schema.String,
  conflicts: Schema.Int
})
/** The outcome of {@link Git.mergeText}. */
export const TextMerge = Schema.Union([TextMergeClean, TextMergeConflicted])
/** The outcome of {@link Git.mergeText}; see {@link TextMerge}. */
export type TextMerge = typeof TextMerge.Type
```

Both names are added to `GIT_MEMBERS` (`git-seam.ts:236`), which `isGit` checks before `GitKey` accepts a value, and to every in-repo `Git` fake. `PLUGIN_API_VERSION` (`src/shared/plugin/manifest.ts:23`) goes from `0.0.54` to `0.0.55`, as its JSDoc requires for any change to what plugins receive, and every shipped `plugin.json` `api` field follows.

`dia-git` (`plugins/dia-git/git.ts`) implements `mergeText` by writing the three texts to a scoped temporary directory and running `git merge-file -p ours base theirs`. Exit 0 is `TextMergeClean.make({ text: stdout })`. Exit 1 to 127 is `TextMergeConflicted.make({ text: stdout, conflicts: exitCode })`. Any other exit code (git reports an error as 255) and a spawn failure (`-1`, `git.ts:127`) fail with `GitError`. The exit codes were checked by running git 2.x in round 1; the cap of 127 is from git's `merge-file` documentation. `fileAt` resolves `rev` to a commit (a `GitError` when it names none), then runs `git rev-parse --verify --quiet <commit>:<path>`, which exits 1 when the commit has no such file (`None`), and reads the blob with `git cat-file blob`. It reads no stderr text, so it does not depend on git's language.

## Part 2: the base and the raised record

The base of a shipped skill is the shipped `SKILL.md` text that the meta repo's copy last took in: the copy dia created, committed, found equal, or last reconciled to. dia-meta stores two records in `<dataDir>/shipped-skills.json`, decoded with `Schema.decodeUnknownEffect(Schema.fromJsonString(ShippedSkillRecords))` (`node_modules/effect/src/Schema.ts:1527`, `:9835`):

```ts
/**
 * What dia-meta knows about each shipped skill, keyed by skill folder name. `base` is the shipped
 * text the meta repo's copy last took in. `raised` is the Creator thread started for a conflict:
 * `theirs`, the shipped text it was started for, and `ours`, the copy it was started from.
 */
export const ShippedSkillRecords = Schema.Struct({
  base: Schema.Record(Schema.String, Schema.String),
  raised: Schema.Record(Schema.String, Schema.Struct({ theirs: Schema.String, ours: Schema.String }))
})
/** The decoded {@link ShippedSkillRecords}. */
export type ShippedSkillRecords = typeof ShippedSkillRecords.Type
```

A missing or undecodable file reads as two empty records, with a log line for the undecodable case. `makeShippedSkills` loads the file once into a `Ref<ShippedSkillRecords>`. Every change runs under a one-permit `Semaphore`: it updates the `Ref`, then writes the whole file. A failed write is logged and the `Ref` stays authoritative for the session. `sync` and `raiseConflicts` can therefore run at the same time without losing an entry.

When `base` has no entry for a skill, the base is the file at the newest non-merge commit authored by `dia` that touched `plugin/skills/<skill>/SKILL.md`: `Git.log(directory, ['--no-merges', '--author=^dia <dia@localhost>$', '--grep=^docs: update the built-in meta repo skills$', '--grep=^chore: create the meta repo$', '-1', '--format=%H', '--', path])`. The two `--grep` patterns leave out Creator revert commits, which dia also authors, then `Git.fileAt` at that commit. When neither gives a base, the skill has no base.

## Part 3: `ShippedSkills`

`plugins/dia-meta/shipped-skills.ts` owns the records, the merge, the pending conflicts and the thread start. Host code sees two calls:

```ts
/**
 * Brings the meta repo's copies of dia's shipped skills up to date. `sync(git)` reconciles each
 * of `SHIPPED_SKILLS` once and queues each conflict. `raiseConflicts(starter)` starts one Creator
 * thread for each queued conflict, now and whenever `sync` queues another, for as long as its
 * scope is open.
 */
export interface ShippedSkills {
  readonly sync: (git: Git) => Effect.Effect<void>
  readonly raiseConflicts: (starter: CreatorThreadStarter) => Effect.Effect<void, never, Scope.Scope>
}
/**
 * Builds {@link ShippedSkills} for the meta repo in `directory`, with the shipped copies in
 * `skillsSource` and its records in `dataDir/shipped-skills.json`. Call it once per Host plugin
 * scope.
 */
export const makeShippedSkills: (options: {
  readonly directory: string
  readonly skillsSource: string
  readonly dataDir: string
}) => Effect.Effect<ShippedSkills, never, FileSystem.FileSystem | Path.Path>
```

`dia-meta/host.ts` builds it once, calls `sync(git)` after `ensureMetaRepo` inside the existing `whenProvided([GitKey])` fork, and runs `raiseConflicts` inside `ctx.whenProvided([CreatorThreadStarterKey], ...)`. Pending conflicts live in a `SubscriptionRef` inside the module.

`sync` runs only when the repository has a commit. For each skill it reads `ours` (the working-tree file) and `theirs` (the shipped file). It skips the skill with a log line when the shipped file is missing, when `ours` is missing (`ensureMetaFiles` creates it), and when git reports the path as tracked and modified, staged or unstaged, so dia never commits over the user's uncommitted change. An untracked file keeps today's behaviour: `ensureMetaRepo` commits it as is. A failing git command is logged and stops that skill only.

The decision is `reconcile({ ours, theirs, base }, mergeText)`, exported with JSDoc: given the copy, the shipped text, the base as an `Option`, and `Git.mergeText`, it returns a `SkillReconciliation` and touches no file. Its result is a schema union:

```ts
/** The copy already holds the shipped text. */
export const SkillUpToDate = Schema.TaggedStruct('SkillUpToDate', {})
/** A clean merge produced `text`, which differs from the copy. */
export const SkillMerged = Schema.TaggedStruct('SkillMerged', { text: Schema.String })
/** The copy and the shipped text changed the same lines, or there is no base to merge from. */
export const SkillConflicted = Schema.TaggedStruct('SkillConflicted', {
  base: Schema.Option(Schema.String),
  ours: Schema.String,
  theirs: Schema.String
})
/** The outcome of {@link reconcile}: up to date, a clean merge to write, or a conflict to raise. */
export const SkillReconciliation = Schema.Union([SkillUpToDate, SkillMerged, SkillConflicted])
/** The outcome of {@link reconcile}; see {@link SkillReconciliation}. */
export type SkillReconciliation = typeof SkillReconciliation.Type
```

Before `reconcile`, `sync` applies the `raised` record:

| `raised[skill]` | `sync` does |
| --- | --- |
| absent | calls `reconcile` |
| present and `ours === raised[skill].ours` | nothing: the thread is unmerged or was discarded, whatever the shipped text is now (criterion 4) |
| present and `ours !== raised[skill].ours` | takes the change as the thread's resolution: sets `base[skill] = raised[skill].theirs`, clears `raised[skill]`, then calls `reconcile` with that base |

`reconcile` then decides:

| Case | Result | `sync` then |
| --- | --- | --- |
| `ours === theirs` | `SkillUpToDate` | records `base[skill] = theirs` |
| a base exists, `mergeText` is clean, merged `text === ours` | `SkillUpToDate` | records `base[skill] = theirs` |
| a base exists, `mergeText` is clean, `text !== ours` | `SkillMerged` | writes `text`, commits the path as `dia` with `docs: update the built-in meta repo skills` (`Git.commitPaths`, `git-seam.ts:92`), records `base[skill] = theirs`; when the commit fails it writes the file's previous content back and logs `Restored a built-in skill after its commit failed` |
| a base exists and `mergeText` is conflicted, or no base | `SkillConflicted` | queues the conflict |

The base is left unchanged on `SkillConflicted`. After the user merges a Creator thread, the copy holds the agent's combination of the user's lines and dia's change, which differs from `raised[skill].ours`, so the base becomes the shipped text the thread was started for and later shipped copies merge against it. A discarded thread leaves the copy equal to `raised[skill].ours`, so dia raises nothing more for that skill until the user changes the file; any change to the file is then taken as the resolution.

`raiseConflicts` calls `starter.start(conflictMessage(skill, conflict))` for each queued conflict, then records `raised[skill] = { theirs, ours }` and removes it from the queue. A `CreatorUnavailable` failure is logged and leaves the conflict queued and `raised` unchanged. It is tried again when `raiseConflicts` runs with a new starter (dia-creator reloads) or at the next dia start. `raised` is written after `start` returns, so a crash between the two can start a second thread at the next start; this is accepted. When `sync` takes a changed copy as a resolution it logs `Took a changed copy as the resolution` with the skill name.

Each outcome logs with `Effect.logInfo`, giving the skill and the result tag, and each skip logs its reason.

`conflictMessage` fences each copy with a run of backticks one longer than the longest run inside it, because `SKILL.md` files contain code fences:

```
The built-in skill `plugin/skills/<skill>/SKILL.md` changed in dia, and the meta repo's copy has edits that conflict with the change.

Update the file so it keeps the user's edits and includes dia's change. Commit it on this branch. In your reply, list the user's lines you kept and the lines of dia's change you left out, if any.

Base (the copy dia last shipped that this meta repo took in):
<fenced base, or "None: dia has no record of an earlier copy.">

The meta repo's copy:
<fenced ours>

The copy dia ships now:
<fenced theirs>
```

## Part 4: `CreatorThreadStarterKey`

dia-creator's `plugin.json` gains `"exports": ["threads.ts"]`. The new module `plugins/dia-creator/threads.ts` imports only `effect` and `@dia/plugin`:

`CreatorUnavailableReason` (`calls.ts:5`) and `CreatorUnavailable` (`calls.ts:13`) move here unchanged, and `calls.ts` re-exports both:

```ts
/** A Creator thread could not start; `reason` says why. */
export class CreatorUnavailable extends Schema.TaggedError<CreatorUnavailable>()('CreatorUnavailable', {
  reason: CreatorUnavailableReason,
  message: Schema.String
}) {}
/** Starts a Creator thread that is sent `text` and returns its run id; its tab is listed under Meta and not selected. */
export interface CreatorThreadStarter {
  readonly start: (text: string) => Effect.Effect<string, CreatorUnavailable>
}
/** The service key under which dia-creator provides its {@link CreatorThreadStarter}. */
export const CreatorThreadStarterKey = ServiceKey.make('creatorThreadStarter', isCreatorThreadStarter)
```

`CreatorThreadStarter` is its own interface because `creator-threads.ts` imports `@dia-plugin/dia-agent-definitions` and cannot be an exported module; `CreatorThreads['start']` must stay assignable to `CreatorThreadStarter['start']`. dia-creator's Host entry provides it with `ctx.provide(CreatorThreadStarterKey, { start: threads.start })`, next to the `StartCreatorThread` handler. Adding `exports` to `plugin.json` does not change `PLUGIN_API_VERSION`. dia-meta imports `@dia-plugin/dia-creator/threads`, as it already imports `@dia-plugin/dia-skills/*` (`host.ts:8-9`). Because dia-meta uses `whenProvided`, not `inject`, neither plugin waits for the other to load, and dia-creator's existing `whenProvided([... MetaRepoKey ...])` stays as it is.

## Part 5: docs

- `ensureMetaFiles` and `ensureMetaRepo` JSDoc point to `ShippedSkills` for existing files.
- `plugins/dia-meta/building-dia-plugins/SKILL.md` replaces "dia writes this `SKILL.md` only when it is missing, so an edit to it is kept" with: dia merges a new shipped copy into an edited one at start, and opens a Creator thread when the two conflict.
- `plugins/dia-meta/writing-meta-skills/SKILL.md` replaces its "only when they are missing" sentence the same way, and states that dia skips a copy with uncommitted changes.
- ADR-0100 records the choice (three-way merge, Creator thread for conflicts, records in dia-meta's data folder) and amends ADR-0025. ADR index row added.

## Tests

- `plugins/dia-git/git.test.ts`: `mergeText` gives `TextMergeClean` holding both sides' changes for edits to different lines, and `TextMergeConflicted` with `conflicts: 1` for one overlapping edit; `fileAt` returns a committed file, and `None` for a path the commit lacks.
- `plugins/dia-meta/shipped-skills.test.ts`, `reconcile`: each row of the Part 3 table.
- `plugins/dia-meta/shipped-skills.test.ts`, `sync` and `raiseConflicts` in a real temporary git repo:
  - criterion 1, asserting the new commit's author is `dia`; criteria 2 and 5;
  - criterion 3: the file and `HEAD` are unchanged and one thread is started with a message holding all three copies; with no base, the message holds `None: dia has no record of an earlier copy.`;
  - criterion 4: a new `makeShippedSkills` over the same `dataDir` and meta repo, then `sync` with the same shipped copy, and again with a newer one, starts no thread and adds no commit while the copy equals `raised.ours`;
  - a missing shipped file and a missing copy are skipped with no commit;
  - after a resolution that differs from `theirs` is committed, the next `sync` sets the base to `raised.theirs`, makes no commit when the merge equals the copy, and a newer shipped copy that changes other lines then merges cleanly;
  - after the thread is discarded, `sync` raises nothing until the copy changes;
  - a copy that differs from the shipped text only in `\r\n` line endings is up to date;
  - a tracked, modified file is skipped; with no record, the base comes from the last `dia` commit and ignores a commit by an author named `media`;
  - a `CreatorUnavailable` failure leaves the conflict queued and starts it on the next `raiseConflicts`.

## Design rationale

- The records live in dia-meta's data folder, not in the meta repo, so they never show in the user's history. Git history is only the fallback for meta repos created before this change.
- The base moves only when the meta repo's copy has taken in the shipped text, so a discarded or delayed Creator thread never drops dia's change from later merges. dia cannot tell a merged thread from any other edit to the file, so after a thread is raised, the first change to the copy is taken as the resolution. An unrelated hand edit made while the thread is unmerged, or after it was discarded, therefore counts as the resolution too, and dia's change is not merged in. The thread's branch stays available to merge afterwards, and the log line names the skill.
- `mergeText` is a `Git` method because git is already required for the meta repo's history and `git merge-file` is a tested three-way merge; no package is added.
- `ShippedSkills` owns the records, the merge and the hand-off to Creator threads, so `host.ts` only wires two calls to the services they need.

## Rejected alternatives

- Replace only unedited files: users who edited a shipped skill would never get new sections (the case in the issue).
- dia-owned marker sections: changes the file format and loses edits inside the markers.
- One-shot `generateText` merge: the user chose review through a Creator thread.
- Record the shipped text as the base when a thread starts: a discarded thread or a newer shipped copy would then drop dia's change silently (round 1).

## Refinement Record

Round 1 (sonnet):
- *Correctness, blocker*: base recorded at thread start loses changes. Applied: base moves only on `SkillUpToDate`/`SkillMerged`; separate `raised` record.
- *Correctness, blocker*: `merge-file` exit codes. Applied: 0 clean, 1–127 conflicted, others fail.
- *Correctness, blocker*: `ensureMetaRepo` is forked and returns `void`. Applied: new `ShippedSkills` module with `sync` and `raiseConflicts`.
- *Correctness, blocker*: dia-creator has no `exports`; `calls.ts` pulls `effect/rpc`. Applied: `threads.ts` holds `CreatorUnavailable`.
- *Correctness, blocker*: `--author` regex and merges. Applied: anchored pattern, `--no-merges`.
- *Major*: clean merge equal to `ours`; nested fences; `@dia/plugin` exports; schema-derived results; logging; untracked files; one module owns the hand-off. Applied.
- *Minor*: line endings stated; import path stated; two tests added. Applied.

Round 2 (sonnet):
- *Correctness, blocker*: after a merged thread the copy holds the agent's combination, so the base never advanced. Applied: `raised` stores `{ theirs, ours }`; a changed copy sets the base to `raised.theirs`.
- *Correctness, major*: a newer shipped copy opened a second thread on the same unmerged file. Applied: no thread while the copy equals `raised.ours`; criterion 4 covers newer copies.
- *Correctness, major*: `Schema.TaggedErrorClass` does not exist. Applied: `Schema.TaggedError`, with `CreatorUnavailableReason` moved too.
- *Minor*: reuse `CreatorThreads['start']`. Applied in part: a separate interface, because `creator-threads.ts` cannot be exported; assignability required.
- *Minor*: citations, `\n` normalisation before equality, JSDoc on `makeShippedSkills`, `ShippedSkillRecords` and `reconcile`. Applied. (The "plugin API version unchanged" note was corrected in round 3.)

Round 3 (sonnet), no blockers:
- *Correctness, major*: `GIT_MEMBERS` gates `isGit`. Applied, with `PLUGIN_API_VERSION` 0.0.54 → 0.0.55 per `manifest.ts:18-19`.
- *Correctness, major*: concurrent read-modify-write of `shipped-skills.json`. Applied: one `Ref` under a one-permit `Semaphore`. The residual (an unrelated edit after a discard ends the conflict) is stated in the rationale and logged.
- *Minor*: `fileAt` maps only git's "does not exist" stderr to `None`; criterion 4 tested across a new instance; author, no-base and skip tests; type aliases and JSDoc for `SkillReconciliation` and `ShippedSkillRecords`; retry and crash-window wording. Applied.
