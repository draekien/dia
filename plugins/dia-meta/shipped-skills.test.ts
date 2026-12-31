import { type CreatorThreadStarter, CreatorUnavailable } from '@dia-plugin/dia-creator/threads'
import type { Git } from '@dia-plugin/dia-git/git'
import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Duration, Effect, FileSystem, Option, Path, Queue, type Scope } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { ensureMetaRepo } from './meta-repo'
import {
  conflictMessage,
  makeShippedSkills,
  reconcile,
  SkillConflicted,
  SkillMerged,
  SkillUpToDate
} from './shipped-skills'

const SKILL = 'building-dia-plugins'
const SKILL_PATH = `plugin/skills/${SKILL}/SKILL.md`
const NO_BASE = 'None: dia has no record of an earlier copy.'

const doc = (changes: Record<number, string> = {}) =>
  Array.from({ length: 12 }, (_, index) => changes[index] ?? `Rule ${index}.`)
    .map((line) => `${line}\n`)
    .join('')

const SHIPPED_V1 = doc()
const SHIPPED_V2 = doc({ 8: 'Rule 8, as dia now ships it.' })

const gitIn = (directory: string, ...args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.string(ChildProcess.make('git', [...args]).pipe(ChildProcess.setCwd(directory)))
  ).pipe(Effect.map((output) => output.trim()))

const commitAs = (directory: string, author: { name: string; email: string }, message: string) =>
  gitIn(
    directory,
    '-c',
    `user.name=${author.name}`,
    '-c',
    `user.email=${author.email}`,
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--no-verify',
    '-q',
    '-am',
    message
  )

const USER = { name: 'user', email: 'user@example.com' }

const recordingStarter = Effect.gen(function* () {
  const messages = yield* Queue.unbounded<string>()
  const starter: CreatorThreadStarter = {
    start: (text) => Queue.offer(messages, text).pipe(Effect.as('run-1'))
  }
  return { messages, starter }
})

const failingStarter: CreatorThreadStarter = {
  start: () =>
    Effect.fail(new CreatorUnavailable({ reason: 'no-model', message: 'No model is chosen' }))
}

const settle = Effect.sleep(Duration.millis(200))

const metaRepo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* makeGit
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-shipped-' })
  const skillsSource = path.join(root, 'shipped')
  const directory = path.join(root, 'repo')
  const dataDir = path.join(root, 'data')
  const ship = (skill: string, text: string) =>
    Effect.gen(function* () {
      const target = path.join(skillsSource, skill, 'SKILL.md')
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      yield* fs.writeFileString(target, text)
    })
  yield* ship(SKILL, SHIPPED_V1)
  yield* ship('writing-meta-skills', 'Name the folder first.\n')
  yield* ensureMetaRepo(directory, skillsSource, git)
  const copyFile = path.join(directory, SKILL_PATH)
  const readCopy = fs.readFileString(copyFile)
  const writeCopy = (text: string) => fs.writeFileString(copyFile, text)
  const head = gitIn(directory, 'rev-parse', 'HEAD')
  const make = makeShippedSkills({ directory, skillsSource, dataDir })
  return { fs, git, directory, ship, readCopy, writeCopy, head, make, skillsSource, path }
})

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const mergeText: Effect.Effect<Git['mergeText'], never, NodeServices.NodeServices> = makeGit.pipe(
  Effect.map((git) => git.mergeText)
)

describe('reconcile', { timeout: 30_000 }, () => {
  it.live('is up to date when the copy equals the shipped text', () =>
    live(
      Effect.gen(function* () {
        const outcome = yield* reconcile(
          { ours: SHIPPED_V2, theirs: SHIPPED_V2, base: Option.none() },
          yield* mergeText
        )

        assert.deepStrictEqual(outcome, SkillUpToDate.make({}))
      })
    )
  )

  it.live('is up to date when the copy already holds the shipped change and more', () =>
    live(
      Effect.gen(function* () {
        const ours = doc({ 1: 'Rule 1, as the user wrote it.', 8: 'Rule 8, as dia now ships it.' })

        const outcome = yield* reconcile(
          { ours, theirs: SHIPPED_V2, base: Option.some(SHIPPED_V1) },
          yield* mergeText
        )

        assert.deepStrictEqual(outcome, SkillUpToDate.make({}))
      })
    )
  )

  it.live('merges a shipped change into a copy edited on other lines', () =>
    live(
      Effect.gen(function* () {
        const ours = doc({ 1: 'Rule 1, as the user wrote it.' })

        const outcome = yield* reconcile(
          { ours, theirs: SHIPPED_V2, base: Option.some(SHIPPED_V1) },
          yield* mergeText
        )

        assert.deepStrictEqual(
          outcome,
          SkillMerged.make({
            text: doc({ 1: 'Rule 1, as the user wrote it.', 8: 'Rule 8, as dia now ships it.' })
          })
        )
      })
    )
  )

  it.live('is conflicted when the copy and the shipped text change the same line', () =>
    live(
      Effect.gen(function* () {
        const ours = doc({ 8: 'Rule 8, as the user wrote it.' })

        const outcome = yield* reconcile(
          { ours, theirs: SHIPPED_V2, base: Option.some(SHIPPED_V1) },
          yield* mergeText
        )

        assert.deepStrictEqual(
          outcome,
          SkillConflicted.make({ base: Option.some(SHIPPED_V1), ours, theirs: SHIPPED_V2 })
        )
      })
    )
  )

  it.live('is conflicted when the copy differs and there is no base', () =>
    live(
      Effect.gen(function* () {
        const outcome = yield* reconcile(
          { ours: SHIPPED_V1, theirs: SHIPPED_V2, base: Option.none() },
          yield* mergeText
        )

        assert.deepStrictEqual(
          outcome,
          SkillConflicted.make({ base: Option.none(), ours: SHIPPED_V1, theirs: SHIPPED_V2 })
        )
      })
    )
  )
})

describe('conflictMessage', () => {
  it('fences each copy with more backticks than the copy holds', () => {
    const ours = 'Before\n````ts\ncode\n````\n'

    const message = conflictMessage(
      SKILL,
      SkillConflicted.make({ base: Option.none(), ours, theirs: SHIPPED_V2 })
    )

    assert.include(message, `\`\`\`\`\`markdown\n${ours}\`\`\`\`\``)
    assert.include(message, `\`\`\`markdown\n${SHIPPED_V2}\`\`\``)
    assert.include(message, NO_BASE)
    assert.include(message, SKILL_PATH)
  })
})

describe('makeShippedSkills', { timeout: 60_000 }, () => {
  it.live('commits the new shipped copy as dia when the copy is unedited', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, readCopy, make } = yield* metaRepo
        yield* ship(SKILL, SHIPPED_V2)

        yield* (yield* make).sync(git)

        assert.strictEqual(yield* readCopy, SHIPPED_V2)
        assert.strictEqual(
          yield* gitIn(directory, 'log', '-1', '--format=%an <%ae>|%s'),
          'dia <dia@localhost>|docs: update the built-in meta repo skills'
        )
      })
    )
  )

  it.live("merges the shipped change into the user's edits and commits it as dia", () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, readCopy, writeCopy, make } = yield* metaRepo
        yield* writeCopy(doc({ 1: 'Rule 1, as the user wrote it.' }))
        yield* commitAs(directory, USER, 'docs: edit rule 1')
        yield* ship(SKILL, SHIPPED_V2)

        yield* (yield* make).sync(git)

        assert.strictEqual(
          yield* readCopy,
          doc({ 1: 'Rule 1, as the user wrote it.', 8: 'Rule 8, as dia now ships it.' })
        )
        assert.strictEqual(yield* gitIn(directory, 'log', '-1', '--format=%an'), 'dia')
      })
    )
  )

  it.live('makes no commit when the copy already equals the shipped copy', () =>
    live(
      Effect.gen(function* () {
        const { git, head, make } = yield* metaRepo
        const before = yield* head
        const { messages, starter } = yield* recordingStarter
        const shippedSkills = yield* make

        yield* shippedSkills.sync(git)
        yield* shippedSkills.raiseConflicts(starter)
        yield* settle

        assert.strictEqual(yield* head, before)
        assert.strictEqual(yield* Queue.size(messages), 0)
      })
    )
  )

  it.live('starts one Creator thread holding all three copies when the edits conflict', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, readCopy, writeCopy, head, make } = yield* metaRepo
        const ours = doc({ 8: 'Rule 8, as the user wrote it.' })
        yield* writeCopy(ours)
        yield* commitAs(directory, USER, 'docs: edit rule 8')
        const before = yield* head
        yield* ship(SKILL, SHIPPED_V2)
        const { messages, starter } = yield* recordingStarter
        const shippedSkills = yield* make

        yield* shippedSkills.sync(git)
        yield* shippedSkills.raiseConflicts(starter)
        const message = yield* Queue.take(messages)
        yield* settle

        assert.strictEqual(
          message,
          conflictMessage(
            SKILL,
            SkillConflicted.make({ base: Option.some(SHIPPED_V1), ours, theirs: SHIPPED_V2 })
          )
        )
        assert.strictEqual(yield* Queue.size(messages), 0)
        assert.strictEqual(yield* readCopy, ours)
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live('starts no second thread after a restart while the first is unmerged', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, writeCopy, head, make } = yield* metaRepo
        yield* writeCopy(doc({ 8: 'Rule 8, as the user wrote it.' }))
        yield* commitAs(directory, USER, 'docs: edit rule 8')
        yield* ship(SKILL, SHIPPED_V2)
        const first = yield* recordingStarter
        const firstRun = yield* make
        yield* firstRun.sync(git)
        yield* firstRun.raiseConflicts(first.starter)
        yield* Queue.take(first.messages)
        const before = yield* head
        const second = yield* recordingStarter

        const restarted = yield* make
        yield* restarted.raiseConflicts(second.starter)
        yield* restarted.sync(git)
        yield* ship(SKILL, doc({ 3: 'Rule 3, newer.', 8: 'Rule 8, as dia now ships it.' }))
        yield* restarted.sync(git)
        yield* settle

        assert.strictEqual(yield* Queue.size(second.messages), 0)
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live(
    'takes a merged thread as the resolution and merges later shipped copies against it',
    () =>
      live(
        Effect.gen(function* () {
          const { git, directory, ship, readCopy, writeCopy, head, make } = yield* metaRepo
          yield* writeCopy(doc({ 8: 'Rule 8, as the user wrote it.' }))
          yield* commitAs(directory, USER, 'docs: edit rule 8')
          yield* ship(SKILL, SHIPPED_V2)
          const { messages, starter } = yield* recordingStarter
          const shippedSkills = yield* make
          yield* shippedSkills.sync(git)
          yield* shippedSkills.raiseConflicts(starter)
          yield* Queue.take(messages)
          const resolution = doc({ 8: 'Rule 8, as the user wrote it, with what dia now ships.' })
          yield* writeCopy(resolution)
          yield* commitAs(directory, USER, 'docs: resolve rule 8')
          const resolved = yield* head

          yield* shippedSkills.sync(git)
          const afterResolution = yield* head
          yield* ship(SKILL, doc({ 1: 'Rule 1, newer.', 8: 'Rule 8, as dia now ships it.' }))
          yield* shippedSkills.sync(git)
          yield* settle

          assert.strictEqual(afterResolution, resolved)
          assert.strictEqual(
            yield* readCopy,
            doc({
              1: 'Rule 1, newer.',
              8: 'Rule 8, as the user wrote it, with what dia now ships.'
            })
          )
          assert.strictEqual(yield* gitIn(directory, 'log', '-1', '--format=%an'), 'dia')
          assert.strictEqual(yield* Queue.size(messages), 0)
        })
      )
  )

  it.live('raises nothing after a discarded thread until the copy changes', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, writeCopy, head, make } = yield* metaRepo
        yield* writeCopy(doc({ 8: 'Rule 8, as the user wrote it.' }))
        yield* commitAs(directory, USER, 'docs: edit rule 8')
        yield* ship(SKILL, SHIPPED_V2)
        const { messages, starter } = yield* recordingStarter
        const shippedSkills = yield* make
        yield* shippedSkills.sync(git)
        yield* shippedSkills.raiseConflicts(starter)
        yield* Queue.take(messages)
        const before = yield* head

        yield* shippedSkills.sync(git)
        yield* settle

        assert.strictEqual(yield* Queue.size(messages), 0)
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live('leaves a copy that differs from the shipped copy only in CRLF line endings', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, readCopy, writeCopy, head, make } = yield* metaRepo
        const crlf = SHIPPED_V1.replaceAll('\n', '\r\n')
        yield* writeCopy(crlf)
        yield* commitAs(directory, USER, 'docs: use CRLF').pipe(Effect.ignore)
        const before = yield* head

        yield* (yield* make).sync(git)

        assert.strictEqual(yield* head, before)
        assert.strictEqual(yield* readCopy, crlf)
      })
    )
  )

  it.live('skips a copy with uncommitted changes', () =>
    live(
      Effect.gen(function* () {
        const { git, ship, readCopy, writeCopy, head, make } = yield* metaRepo
        const uncommitted = doc({ 1: 'Rule 1, not yet committed.' })
        yield* writeCopy(uncommitted)
        yield* ship(SKILL, SHIPPED_V2)
        const before = yield* head

        yield* (yield* make).sync(git)

        assert.strictEqual(yield* readCopy, uncommitted)
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live('skips a skill whose copy the user deleted, and one dia no longer ships', () =>
    live(
      Effect.gen(function* () {
        const { fs, path, git, directory, ship, skillsSource, head, make } = yield* metaRepo
        yield* gitIn(directory, 'rm', '-q', SKILL_PATH)
        yield* commitAs(directory, USER, 'docs: remove the plugin skill')
        yield* fs.remove(path.join(skillsSource, 'writing-meta-skills'), { recursive: true })
        yield* ship(SKILL, SHIPPED_V2)
        const before = yield* head

        yield* (yield* make).sync(git)

        assert.isFalse(yield* fs.exists(path.join(directory, SKILL_PATH)))
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live(
    'takes the base from the last commit by dia, not by an author whose name ends in dia',
    () =>
      live(
        Effect.gen(function* () {
          const { git, directory, ship, writeCopy, head, make } = yield* metaRepo
          yield* writeCopy(doc({ 8: 'Rule 8, as media wrote it.' }))
          yield* commitAs(directory, { name: 'media', email: 'dia@localhost' }, 'docs: edit rule 8')
          yield* ship(SKILL, SHIPPED_V2)
          const before = yield* head
          const { messages, starter } = yield* recordingStarter
          const shippedSkills = yield* make

          yield* shippedSkills.sync(git)
          yield* shippedSkills.raiseConflicts(starter)
          const message = yield* Queue.take(messages)

          assert.include(message, `\`\`\`markdown\n${SHIPPED_V1}\`\`\``)
          assert.strictEqual(yield* head, before)
        })
      )
  )

  it.live('takes the base from a dia skill commit, not a Creator revert that dia authored', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, writeCopy, head, make } = yield* metaRepo
        yield* writeCopy(doc({ 8: 'Rule 8, as the user wrote it.' }))
        yield* commitAs(
          directory,
          { name: 'dia', email: 'dia@localhost' },
          'Revert one Creator turn'
        )
        yield* ship(SKILL, SHIPPED_V2)
        const before = yield* head
        const { messages, starter } = yield* recordingStarter
        const shippedSkills = yield* make

        yield* shippedSkills.sync(git)
        yield* shippedSkills.raiseConflicts(starter)
        const message = yield* Queue.take(messages)

        assert.include(message, `\`\`\`markdown\n${SHIPPED_V1}\`\`\``)
        assert.strictEqual(yield* head, before)
      })
    )
  )

  it.live('keeps a conflict queued when Creator is unavailable and starts it later', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, ship, writeCopy, make } = yield* metaRepo
        yield* writeCopy(doc({ 8: 'Rule 8, as the user wrote it.' }))
        yield* commitAs(directory, USER, 'docs: edit rule 8')
        yield* ship(SKILL, SHIPPED_V2)
        const shippedSkills = yield* make
        yield* shippedSkills.sync(git)
        yield* Effect.scoped(
          shippedSkills.raiseConflicts(failingStarter).pipe(Effect.andThen(settle))
        )
        const { messages, starter } = yield* recordingStarter

        yield* shippedSkills.raiseConflicts(starter)
        const message = yield* Queue.take(messages)

        assert.include(message, SKILL_PATH)
      })
    )
  )
})
