import type { CreatorThreadStarter } from '@dia-plugin/dia-creator/threads'
import type { Git, GitError, GitStatusEntry } from '@dia-plugin/dia-git/git'
import {
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Ref,
  Schema,
  type Scope,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import {
  FIRST_COMMIT,
  normaliseLineEndings,
  SHIPPED_SKILLS,
  SKILL_COMMIT,
  shippedSkillPath
} from './meta-repo'

/**
 * What dia-meta knows about each shipped skill, keyed by skill folder name. `base` is the shipped
 * text the meta repo's copy last took in. `raised` is the Creator thread started for a conflict:
 * `theirs`, the shipped text it was started for, and `ours`, the copy it was started from.
 */
export const ShippedSkillRecords = Schema.Struct({
  base: Schema.Record(Schema.String, Schema.String),
  raised: Schema.Record(
    Schema.String,
    Schema.Struct({ theirs: Schema.String, ours: Schema.String })
  )
})
/** The decoded {@link ShippedSkillRecords}. */
export type ShippedSkillRecords = typeof ShippedSkillRecords.Type

/** The meta repo's copy already holds the shipped text. */
export const SkillUpToDate = Schema.TaggedStruct('SkillUpToDate', {})
/** A clean merge produced `text`, which differs from the meta repo's copy. */
export const SkillMerged = Schema.TaggedStruct('SkillMerged', { text: Schema.String })
/**
 * The meta repo's copy (`ours`) and the shipped text (`theirs`) changed the same lines since
 * `base`, or there is no base to merge from.
 */
export const SkillConflicted = Schema.TaggedStruct('SkillConflicted', {
  base: Schema.Option(Schema.String),
  ours: Schema.String,
  theirs: Schema.String
})
/** A {@link SkillConflicted} value. */
export type SkillConflicted = typeof SkillConflicted.Type
/** The outcome of {@link reconcile}: up to date, a clean merge to write, or a conflict to raise. */
export const SkillReconciliation = Schema.Union([SkillUpToDate, SkillMerged, SkillConflicted])
/** The outcome of {@link reconcile}; see {@link SkillReconciliation}. */
export type SkillReconciliation = typeof SkillReconciliation.Type

/**
 * Decides how the meta repo's copy of a shipped skill (`ours`) takes in the shipped text
 * (`theirs`), given the shipped text the copy last took in (`base`, none when unknown). Merges
 * with `mergeText` when the copy differs from the shipped text and a base exists. Writes no file.
 * Pass texts with `\n` line endings.
 */
export const reconcile = Effect.fnUntraced(function* (
  texts: { readonly ours: string; readonly theirs: string; readonly base: Option.Option<string> },
  mergeText: Git['mergeText']
) {
  const { ours, theirs, base } = texts
  if (ours === theirs) return SkillUpToDate.make({})
  if (Option.isNone(base)) return SkillConflicted.make({ base, ours, theirs })
  const merge = yield* mergeText({ ours, base: base.value, theirs })
  if (merge._tag === 'TextMergeConflicted') return SkillConflicted.make({ base, ours, theirs })
  if (merge.text === ours) return SkillUpToDate.make({})
  return SkillMerged.make({ text: merge.text })
})

const fenced = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}markdown\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`
}

/**
 * The first message of the Creator thread that resolves `conflict` in shipped skill `skill`. It
 * names the skill file, asks for a commit that keeps the user's edits and adds dia's change, and
 * holds the base, the meta repo's copy and the shipped copy, each in its own code fence.
 */
export const conflictMessage = (skill: string, conflict: SkillConflicted): string =>
  [
    `The built-in skill \`${shippedSkillPath(skill)}\` changed in dia, and the meta repo's copy has edits that conflict with the change.`,
    "Update the file so it keeps the user's edits and includes dia's change. Commit it on this branch. In your reply, list the user's lines you kept and the lines of dia's change you left out, if any.",
    'Base (the copy dia last shipped that this meta repo took in):',
    Option.match(conflict.base, {
      onNone: () => 'None: dia has no record of an earlier copy.',
      onSome: fenced
    }),
    "The meta repo's copy:",
    fenced(conflict.ours),
    'The copy dia ships now:',
    fenced(conflict.theirs)
  ].join('\n\n')

/**
 * Brings the meta repo's copies of dia's shipped skills up to date. `sync(git)` reconciles each
 * of the shipped skills once and queues each conflict; it never fails. `raiseConflicts(starter)`
 * starts one Creator thread for each queued conflict, now and whenever `sync` queues another, for
 * as long as its scope is open.
 */
export interface ShippedSkills {
  readonly sync: (git: Git) => Effect.Effect<void>
  readonly raiseConflicts: (
    starter: CreatorThreadStarter
  ) => Effect.Effect<void, never, Scope.Scope>
}

const RECORDS_FILE = 'shipped-skills.json'
const SKILL_FILE = 'SKILL.md'
const DIA_AUTHOR = `^${SKILL_COMMIT.author.name} <${SKILL_COMMIT.author.email}>$`
const DIA_MESSAGES = [SKILL_COMMIT.message, FIRST_COMMIT.message]

const emptyRecords = (): ShippedSkillRecords => ({ base: {}, raised: {} })
const decodeRecords = Schema.decodeUnknownEffect(Schema.fromJsonString(ShippedSkillRecords))
const encodeRecords = Schema.encodeEffect(Schema.fromJsonString(ShippedSkillRecords))

const changedInGit = (entries: ReadonlyArray<GitStatusEntry>, file: string): boolean =>
  entries.some(
    (entry) => entry.path === file || (entry.path.endsWith('/') && file.startsWith(entry.path))
  )

/**
 * Builds {@link ShippedSkills} for the meta repo in `directory`, with the shipped copies in
 * `skillsSource` (one folder per skill holding a `SKILL.md`) and its records in
 * `dataDir/shipped-skills.json`. Call it once per Host plugin scope, and run `sync` after
 * `ensureMetaRepo`.
 */
export const makeShippedSkills = Effect.fn('ShippedSkills.make')(function* (options: {
  readonly directory: string
  readonly skillsSource: string
  readonly dataDir: string
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { directory, skillsSource, dataDir } = options
  const recordsFile = path.join(dataDir, RECORDS_FILE)

  const loadRecords = fs.readFileString(recordsFile).pipe(
    Effect.flatMap(decodeRecords),
    Effect.catch((error) =>
      error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
        ? Effect.succeed(emptyRecords())
        : Effect.logWarning('Could not read the shipped skill records; starting with none', {
            file: recordsFile,
            error: String(error)
          }).pipe(Effect.as(emptyRecords()))
    )
  )

  const records = yield* Ref.make(yield* loadRecords)
  const writing = yield* Semaphore.make(1)
  const pending = yield* SubscriptionRef.make<ReadonlyMap<string, SkillConflicted>>(new Map())

  const updateRecords = (change: (current: ShippedSkillRecords) => ShippedSkillRecords) =>
    Effect.gen(function* () {
      const next = yield* Ref.updateAndGet(records, change)
      yield* encodeRecords(next).pipe(
        Effect.flatMap((json) =>
          fs
            .makeDirectory(dataDir, { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(recordsFile, json)))
        ),
        Effect.catch((error) =>
          Effect.logWarning('Could not save the shipped skill records', {
            file: recordsFile,
            error: String(error)
          })
        )
      )
    }).pipe(writing.withPermits(1))

  const recordBase = Effect.fnUntraced(function* (skill: string, theirs: string) {
    if ((yield* Ref.get(records)).base[skill] === theirs) return
    yield* updateRecords((current) => ({ ...current, base: { ...current.base, [skill]: theirs } }))
  })

  const queueConflict = (skill: string, conflict: SkillConflicted) =>
    SubscriptionRef.update(pending, (current) => new Map(current).set(skill, conflict))

  const clearConflict = (skill: string) =>
    SubscriptionRef.update(pending, (current) => {
      const next = new Map(current)
      next.delete(skill)
      return next
    })

  const readText = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.map((text) => Option.some(normaliseLineEndings(text))),
      Effect.orElseSucceed(() => Option.none<string>())
    )

  const committedBase = Effect.fnUntraced(function* (git: Git, file: string) {
    const commit = (yield* git.log(directory, [
      '--no-merges',
      `--author=${DIA_AUTHOR}`,
      ...DIA_MESSAGES.map((message) => `--grep=^${message}$`),
      '-1',
      '--format=%H',
      '--',
      file
    ])).trim()
    if (commit === '') return Option.none<string>()
    return Option.map(yield* git.fileAt(directory, commit, file), normaliseLineEndings)
  })

  const baseOf = Effect.fnUntraced(function* (git: Git, skill: string, file: string) {
    const recorded = (yield* Ref.get(records)).base[skill]
    if (recorded !== undefined) return Option.some(recorded)
    return yield* committedBase(git, file)
  })

  const syncSkill = Effect.fnUntraced(function* (
    git: Git,
    entries: ReadonlyArray<GitStatusEntry>,
    skill: string
  ) {
    const file = shippedSkillPath(skill)
    const theirs = yield* readText(path.join(skillsSource, skill, SKILL_FILE))
    if (Option.isNone(theirs)) {
      return yield* Effect.logWarning('dia shipped no copy of a built-in skill; skipping it', {
        skill
      })
    }
    const ours = yield* readText(path.join(directory, file))
    if (Option.isNone(ours)) {
      return yield* Effect.logInfo('The meta repo has no copy of a built-in skill; skipping it', {
        skill
      })
    }
    if (changedInGit(entries, file)) {
      return yield* Effect.logInfo(
        'A built-in skill has uncommitted changes in the meta repo; skipping it',
        { skill }
      )
    }
    const raised = (yield* Ref.get(records)).raised[skill]
    if (raised !== undefined && raised.ours === ours.value) {
      return yield* Effect.logInfo('A built-in skill waits for its Creator thread', { skill })
    }
    if (raised !== undefined) {
      yield* updateRecords((current) => {
        const { [skill]: _, ...rest } = current.raised
        return { base: { ...current.base, [skill]: raised.theirs }, raised: rest }
      })
      yield* Effect.logInfo('Took a changed copy as the resolution', { skill })
    }
    const base = yield* baseOf(git, skill, file)
    const outcome = yield* reconcile(
      { ours: ours.value, theirs: theirs.value, base },
      git.mergeText
    )
    yield* Effect.logInfo('Reconciled a built-in skill', { skill, outcome: outcome._tag })
    if (outcome._tag === 'SkillConflicted') return yield* queueConflict(skill, outcome)
    yield* clearConflict(skill)
    if (outcome._tag === 'SkillMerged') {
      const target = path.join(directory, file)
      const original = yield* fs.readFileString(target)
      yield* fs.writeFileString(target, outcome.text)
      yield* git
        .commitPaths(directory, [file], SKILL_COMMIT)
        .pipe(
          Effect.tapError(() =>
            fs
              .writeFileString(target, original)
              .pipe(
                Effect.andThen(
                  Effect.logWarning('Restored a built-in skill after its commit failed', { skill })
                ),
                Effect.ignore
              )
          )
        )
      yield* Effect.logInfo('Committed a merged built-in skill', { skill })
    }
    yield* recordBase(skill, theirs.value)
  })

  const logGitFailure = (skill: string) => (error: GitError) =>
    Effect.logWarning('Stopped updating a built-in skill; a git command failed', {
      skill,
      args: error.args,
      exitCode: error.exitCode,
      stderr: error.stderr
    })

  const logWriteFailure = (skill: string) => (error: PlatformError.PlatformError) =>
    Effect.logWarning('Stopped updating a built-in skill; a file could not be written', {
      skill,
      error: String(error)
    })

  const sync = Effect.fn('ShippedSkills.sync')(
    function* (git: Git) {
      const head = yield* git.resolveCommit(directory, 'HEAD')
      if (Option.isNone(head)) {
        return yield* Effect.logInfo('The meta repo has no commit; built-in skills not updated')
      }
      const entries = yield* git.status(directory)
      for (const skill of SHIPPED_SKILLS) {
        yield* syncSkill(git, entries, skill).pipe(
          Effect.catchTags({
            GitError: logGitFailure(skill),
            PlatformError: logWriteFailure(skill)
          })
        )
      }
    },
    Effect.catchTag('GitError', logGitFailure('*'))
  )

  const raise = Effect.fnUntraced(function* (starter: CreatorThreadStarter, skill: string) {
    const conflict = (yield* SubscriptionRef.get(pending)).get(skill)
    if (conflict === undefined) return
    yield* starter.start(conflictMessage(skill, conflict)).pipe(
      Effect.flatMap((runId) =>
        updateRecords((current) => ({
          ...current,
          raised: { ...current.raised, [skill]: { theirs: conflict.theirs, ours: conflict.ours } }
        })).pipe(
          Effect.andThen(clearConflict(skill)),
          Effect.andThen(
            Effect.logInfo('Started a Creator thread for a built-in skill', { skill, runId })
          )
        )
      ),
      Effect.catchTag('CreatorUnavailable', (error) =>
        Effect.logWarning('Could not start a Creator thread for a built-in skill', {
          skill,
          reason: error.reason,
          message: error.message
        })
      )
    )
  })

  const raiseConflicts = (starter: CreatorThreadStarter) =>
    SubscriptionRef.changes(pending).pipe(
      Stream.runForEach((conflicts) =>
        Effect.forEach([...conflicts.keys()], (skill) => raise(starter, skill), { discard: true })
      ),
      Effect.forkScoped,
      Effect.asVoid
    )

  return { sync, raiseConflicts } satisfies ShippedSkills
})
