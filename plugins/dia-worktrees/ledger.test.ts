import { NodeFileSystem, NodePath } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import type { ReleaseOutcome, WorktreeInfo } from '@shared/domain/pane'
import { WorktreeKept, WorktreeReleased } from '@shared/domain/pane'
import { Duration, Effect, FileSystem, Layer, Option, Path, Result, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { makePluginDatabase } from '../../src/host/services/database'
import {
  Active,
  Kept,
  LedgerStateChanged,
  Leftover,
  LeftoverNotDeleted,
  NeedsDecision,
  Removed,
  WorktreeNotDiscarded
} from './calls'
import { type GitCommands, type GitRelease, LeftOnDisk, type RemoveDirectory } from './git-ops'
import { recordingGitOps } from './host'
import { type Ledger, makeLedger, worktreeMigrations } from './ledger'

const platform = Layer.merge(NodeFileSystem.layer, NodePath.layer)

const PANE = 'aaaaaaaa-0000-4000-8000-000000000001'
const OWNER = { paneId: PANE, label: 'Tab: repo' }
const info = (name: string): WorktreeInfo => ({
  path: `/trees/${name}`,
  branch: `dia/${name}`,
  sourceRepo: '/repo'
})
const A = info('a')

const open = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const filename = path.join(yield* fs.makeTempDirectoryScoped(), 'worktrees.db')
  const sql = yield* makePluginDatabase(filename, 'worktrees')(worktreeMigrations)
  return { sql, ledger: yield* makeLedger(sql) }
})

const rows = (ledger: Ledger) =>
  ledger.changes.pipe(
    Stream.runHead,
    Effect.map((head) => Option.getOrThrow(head))
  )

const stateOf = (ledger: Ledger, path: string) =>
  rows(ledger).pipe(Effect.map((list) => list.find((entry) => entry.info.path === path)?.state))

const neverRelease: Effect.Effect<ReleaseOutcome> = Effect.die('release must not run')

const neverRemove: RemoveDirectory = () => Effect.die('remove must not run')

const released = Effect.succeed(WorktreeReleased.make({}))

const leftOver = (reason: string) => Effect.succeed<GitRelease>(LeftOnDisk.make({ reason }))

const removeFailing =
  (reason: string): RemoveDirectory =>
  (target) =>
    Effect.fail(new LeftoverNotDeleted({ path: target.path, reason }))

describe('worktree ledger', () => {
  it.effect('records a created worktree as Active under its owner label', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open

      yield* ledger.recordCreated(A, OWNER)

      assert.deepStrictEqual(
        (yield* rows(ledger)).map(({ info, owner, state }) => ({ info, owner, state })),
        [{ info: A, owner: OWNER, state: Active.make({}) }]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('marks a released worktree Removed', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)

      const outcome = yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeReleased.make({})),
        neverRemove
      )

      assert.deepStrictEqual(
        [outcome, yield* stateOf(ledger, A.path)],
        [WorktreeReleased.make({}), Removed.make({})]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('marks a kept worktree NeedsDecision with its changed files', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)

      const outcome = yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 3 })),
        neverRemove
      )

      assert.deepStrictEqual(
        [outcome, yield* stateOf(ledger, A.path)],
        [WorktreeKept.make({ changedFiles: 3 }), NeedsDecision.make({ changedFiles: 3 })]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('returns the recorded outcome of a Removed worktree whose directory is gone', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(A, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      const before = (yield* rows(ledger))[0]

      const outcome = yield* ledger.release(A, PANE, neverRelease, neverRemove)

      assert.deepStrictEqual(
        [outcome, (yield* rows(ledger))[0]],
        [WorktreeReleased.make({}), before]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('releases a Removed worktree again while its directory is still on disk', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      const leftover = {
        ...A,
        path: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      }
      yield* ledger.recordCreated(leftover, OWNER)
      yield* ledger.release(leftover, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      let releasedAgain = false

      const outcome = yield* ledger.release(
        leftover,
        PANE,
        Effect.sync(() => {
          releasedAgain = true
          return WorktreeReleased.make({})
        }),
        neverRemove
      )

      assert.deepStrictEqual(
        [releasedAgain, outcome, yield* stateOf(ledger, leftover.path)],
        [true, WorktreeReleased.make({}), Removed.make({})]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('returns WorktreeKept with the stored count for a NeedsDecision worktree', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 2 })),
        neverRemove
      )

      const outcome = yield* ledger.release(A, PANE, neverRelease, neverRemove)

      assert.deepStrictEqual(outcome, WorktreeKept.make({ changedFiles: 2 }))
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('leaves a Kept worktree Kept when it is released again', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 2 })),
        neverRemove
      )
      yield* ledger.keep(A.path)

      const outcome = yield* ledger.release(A, PANE, neverRelease, neverRemove)

      assert.deepStrictEqual(
        [outcome, yield* stateOf(ledger, A.path)],
        [WorktreeKept.make({ changedFiles: 2 }), Kept.make({ changedFiles: 2 })]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('adopts a reattached worktree with no row under the label Pane <paneId>', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open

      yield* ledger.recordReattached(A, PANE)

      assert.deepStrictEqual(
        (yield* rows(ledger)).map(({ owner, state }) => ({ owner, state })),
        [{ owner: { paneId: PANE, label: `Pane ${PANE}` }, state: Active.make({}) }]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('sets a Kept worktree Active on reattach and keeps its label', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 1 })),
        neverRemove
      )
      yield* ledger.keep(A.path)

      yield* ledger.recordReattached(A, PANE)

      const [entry] = yield* rows(ledger)
      assert.deepStrictEqual([entry.state, entry.owner.label], [Active.make({}), 'Tab: repo'])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('discards a NeedsDecision worktree by force-removing it and marking it Removed', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 1 })),
        neverRemove
      )
      const forced: Array<string> = []

      yield* ledger.discard(A.path, (target) =>
        Effect.sync(() => void forced.push(target.path)).pipe(Effect.andThen(released))
      )

      assert.deepStrictEqual([forced, yield* stateOf(ledger, A.path)], [[A.path], Removed.make({})])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('refuses to discard an Active worktree with LedgerStateChanged', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)

      const result = yield* Effect.result(ledger.discard(A.path, () => Effect.die('must not run')))

      assert.deepStrictEqual(
        result,
        Result.fail(new LedgerStateChanged({ path: A.path, state: Active.make({}) }))
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('refuses to keep a Kept worktree with LedgerStateChanged', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 1 })),
        neverRemove
      )
      yield* ledger.keep(A.path)

      const result = yield* Effect.result(ledger.keep(A.path))

      assert.deepStrictEqual(
        result,
        Result.fail(new LedgerStateChanged({ path: A.path, state: Kept.make({ changedFiles: 1 }) }))
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('refuses to discard a worktree the ledger does not know, reporting Removed', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open

      const result = yield* Effect.result(ledger.discard('/trees/none', () => released))

      assert.deepStrictEqual(
        result,
        Result.fail(new LedgerStateChanged({ path: '/trees/none', state: Removed.make({}) }))
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('rejects a Kept row with no changed-file count', () =>
    Effect.gen(function* () {
      const { sql } = yield* open

      const result = yield* Effect.result(
        sql`INSERT INTO worktrees (path, branch, source_repo, pane_id, label, state, changed_files, updated_at)
            VALUES ('/p', 'b', '/r', 'p', 'l', 'Kept', NULL, 0)`
      )

      assert.isTrue(Result.isFailure(result))
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('rejects an unknown state', () =>
    Effect.gen(function* () {
      const { sql } = yield* open

      const result = yield* Effect.result(
        sql`INSERT INTO worktrees (path, branch, source_repo, pane_id, label, state, changed_files, updated_at)
            VALUES ('/p', 'b', '/r', 'p', 'l', 'Lost', NULL, 0)`
      )

      assert.isTrue(Result.isFailure(result))
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('deletes Removed rows older than seven days at start and keeps the rest', () =>
    Effect.gen(function* () {
      const { sql, ledger } = yield* open
      const B = info('b')
      const C = info('c')
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(A, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      yield* ledger.recordCreated(C, OWNER)
      yield* TestClock.adjust(Duration.days(3))
      yield* ledger.recordCreated(B, OWNER)
      yield* ledger.release(B, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      yield* TestClock.adjust(Duration.days(5))

      const restarted = yield* makeLedger(sql)

      assert.deepStrictEqual((yield* rows(restarted)).map((entry) => entry.info.path).sort(), [
        B.path,
        C.path
      ])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('keeps a Removed row exactly seven days old', () =>
    Effect.gen(function* () {
      const { sql, ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.release(A, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      yield* TestClock.adjust(Duration.days(7))

      const restarted = yield* makeLedger(sql)

      assert.strictEqual((yield* rows(restarted)).length, 1)
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('marks a release that left files on disk Leftover and reports it released', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)

      const outcome = yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)

      assert.deepStrictEqual(
        [outcome, yield* stateOf(ledger, A.path)],
        [WorktreeReleased.make({}), Leftover.make({ reason: 'EBUSY: held' })]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('adopts a worktree with no row as Leftover under the label Pane <paneId>', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open

      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)

      assert.deepStrictEqual(
        (yield* rows(ledger)).map(({ owner, state }) => ({ owner, state })),
        [
          {
            owner: { paneId: PANE, label: `Pane ${PANE}` },
            state: Leftover.make({ reason: 'EBUSY: held' })
          }
        ]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('deletes the folder of a Leftover worktree on release instead of releasing it', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)
      const deleted: Array<string> = []

      const outcome = yield* ledger.release(A, PANE, neverRelease, (target) =>
        Effect.sync(() => void deleted.push(target.path))
      )

      assert.deepStrictEqual(
        [outcome, deleted, yield* stateOf(ledger, A.path)],
        [WorktreeReleased.make({}), [A.path], Removed.make({})]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('keeps a Leftover worktree with the new reason when its release deletes nothing', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: first'), neverRemove)

      const outcome = yield* ledger.release(A, PANE, neverRelease, removeFailing('EBUSY: second'))

      assert.deepStrictEqual(
        [outcome, yield* stateOf(ledger, A.path)],
        [WorktreeReleased.make({}), Leftover.make({ reason: 'EBUSY: second' })]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('marks a discarded worktree Leftover when its files stay on disk', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 1 })),
        neverRemove
      )

      yield* ledger.discard(A.path, () =>
        Effect.succeed(LeftOnDisk.make({ reason: 'EBUSY: held' }))
      )

      assert.deepStrictEqual(
        yield* stateOf(ledger, A.path),
        Leftover.make({ reason: 'EBUSY: held' })
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('fails a discard git refused with WorktreeNotDiscarded and keeps the row', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(
        A,
        PANE,
        Effect.succeed(WorktreeKept.make({ changedFiles: 1 })),
        neverRemove
      )

      const result = yield* Effect.result(
        ledger.discard(A.path, () =>
          Effect.fail(new WorktreeNotDiscarded({ path: A.path, reason: 'exit 128' }))
        )
      )

      assert.deepStrictEqual(
        [result, yield* stateOf(ledger, A.path)],
        [
          Result.fail(new WorktreeNotDiscarded({ path: A.path, reason: 'exit 128' })),
          NeedsDecision.make({ changedFiles: 1 })
        ]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('deletes the files of a Leftover worktree and marks it Removed', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)

      yield* ledger.deleteLeftover(A.path, () => Effect.void)

      assert.deepStrictEqual(yield* stateOf(ledger, A.path), Removed.make({}))
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('records the new reason before failing when deleting Leftover files fails', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: first'), neverRemove)

      const result = yield* Effect.result(
        ledger.deleteLeftover(A.path, removeFailing('EBUSY: second'))
      )

      assert.deepStrictEqual(
        [result, yield* stateOf(ledger, A.path)],
        [
          Result.fail(new LeftoverNotDeleted({ path: A.path, reason: 'EBUSY: second' })),
          Leftover.make({ reason: 'EBUSY: second' })
        ]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('refuses to delete the files of an Active worktree with LedgerStateChanged', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.recordCreated(A, OWNER)

      const result = yield* Effect.result(ledger.deleteLeftover(A.path, neverRemove))

      assert.deepStrictEqual(
        result,
        Result.fail(new LedgerStateChanged({ path: A.path, state: Active.make({}) }))
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('requireLeftover accepts a Leftover row and refuses an Active or absent one', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)
      yield* ledger.recordCreated(info('b'), OWNER)

      const results = [
        yield* Effect.result(ledger.requireLeftover(A.path)),
        yield* Effect.result(ledger.requireLeftover(info('b').path)),
        yield* Effect.result(ledger.requireLeftover('/trees/absent'))
      ]

      assert.deepStrictEqual(results, [
        Result.succeed(undefined),
        Result.fail(new LedgerStateChanged({ path: info('b').path, state: Active.make({}) })),
        Result.fail(new LedgerStateChanged({ path: '/trees/absent', state: Removed.make({}) }))
      ])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('refuses to discard or keep a Leftover worktree', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)
      const changed = new LedgerStateChanged({
        path: A.path,
        state: Leftover.make({ reason: 'EBUSY: held' })
      })

      const results = [
        yield* Effect.result(ledger.discard(A.path, () => Effect.die('must not run'))),
        yield* Effect.result(ledger.keep(A.path))
      ]

      assert.deepStrictEqual(results, [Result.fail(changed), Result.fail(changed)])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('retries every Leftover worktree once and leaves the other rows alone', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      const B = info('b')
      const C = info('c')
      yield* ledger.release(A, PANE, leftOver('EBUSY: a'), neverRemove)
      yield* ledger.release(B, PANE, leftOver('EBUSY: b'), neverRemove)
      yield* ledger.recordCreated(C, OWNER)
      const attempts: Array<string> = []

      yield* ledger.retryLeftovers((target) =>
        Effect.sync(() => void attempts.push(target.path)).pipe(
          Effect.andThen(
            target.path === B.path
              ? Effect.fail(new LeftoverNotDeleted({ path: B.path, reason: 'EBUSY: still' }))
              : Effect.void
          )
        )
      )

      assert.deepStrictEqual(
        [
          attempts.sort(),
          yield* stateOf(ledger, A.path),
          yield* stateOf(ledger, B.path),
          yield* stateOf(ledger, C.path)
        ],
        [
          [A.path, B.path],
          Removed.make({}),
          Leftover.make({ reason: 'EBUSY: still' }),
          Active.make({})
        ]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('keeps a Leftover row older than seven days at start', () =>
    Effect.gen(function* () {
      const { sql, ledger } = yield* open
      yield* ledger.release(A, PANE, leftOver('EBUSY: held'), neverRemove)
      yield* TestClock.adjust(Duration.days(30))

      const restarted = yield* makeLedger(sql)

      assert.deepStrictEqual(
        (yield* rows(restarted)).map((entry) => entry.state),
        [Leftover.make({ reason: 'EBUSY: held' })]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('rejects a Leftover row with no reason', () =>
    Effect.gen(function* () {
      const { sql } = yield* open

      const result = yield* Effect.result(
        sql`INSERT INTO worktrees (path, branch, source_repo, pane_id, label, state, changed_files, reason, updated_at)
            VALUES ('/p', 'b', '/r', 'p', 'l', 'Leftover', NULL, NULL, 0)`
      )

      assert.isTrue(Result.isFailure(result))
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('keeps every row written before the Leftover migration', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const filename = path.join(yield* fs.makeTempDirectoryScoped(), 'worktrees.db')
      const before = yield* makePluginDatabase(
        filename,
        'worktrees'
      )({
        '1_create_worktrees': worktreeMigrations['1_create_worktrees']
      })
      yield* before`INSERT INTO worktrees (path, branch, source_repo, pane_id, label, state, changed_files, updated_at)
        VALUES ('/trees/a', 'dia/a', '/repo', ${PANE}, 'Tab: repo', 'Kept', 2, 0)`

      const ledger = yield* makeLedger(
        yield* makePluginDatabase(filename, 'worktrees')(worktreeMigrations)
      )

      assert.deepStrictEqual(
        (yield* rows(ledger)).map((entry) => [entry.info, entry.state]),
        [[A, Kept.make({ changedFiles: 2 })]]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )
})

describe('recordingGitOps', () => {
  const fakeGit = (outcome: GitRelease): GitCommands => ({
    createWorktree: (sourceRepo) =>
      Effect.succeed({ path: '/trees/new', branch: 'dia/new', sourceRepo }),
    reattachWorktree: (worktree) => Effect.succeed(worktree),
    releaseWorktree: () => Effect.succeed(outcome),
    forceRemoveWorktree: () => released,
    deleteWorktreeDirectory: () => Effect.void,
    findIncludedFiles: () => Effect.succeed(Option.none()),
    copyIncludedFiles: () => Effect.succeed([])
  })

  it.effect('records create, reattach and release in the ledger', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      const ops = recordingGitOps(fakeGit(WorktreeKept.make({ changedFiles: 4 })), ledger)

      const created = yield* ops.createWorktree('/repo', OWNER, Option.none())
      const afterCreate = yield* stateOf(ledger, created.path)
      yield* ops.releaseWorktree(created, PANE)
      const afterRelease = yield* stateOf(ledger, created.path)
      yield* ops.reattachWorktree(created, PANE)

      assert.deepStrictEqual(
        [afterCreate, afterRelease, yield* stateOf(ledger, created.path)],
        [Active.make({}), NeedsDecision.make({ changedFiles: 4 }), Active.make({})]
      )
    }).pipe(Effect.scoped, Effect.provide(platform))
  )

  it.effect('moves the paths of rows under a moved folder and returns the live ones', () =>
    Effect.gen(function* () {
      const { ledger } = yield* open
      const B = info('b')
      yield* ledger.recordCreated(A, OWNER)
      yield* ledger.recordCreated(B, OWNER)
      yield* ledger.release(B, PANE, Effect.succeed(WorktreeReleased.make({})), neverRemove)
      yield* ledger.release(info('d'), PANE, leftOver('EBUSY: held'), neverRemove)
      yield* ledger.recordCreated({ ...info('c'), path: '/elsewhere/c' }, OWNER)

      const moved = yield* ledger.movePaths({ from: '/trees', to: '/dia-trees' })

      assert.deepStrictEqual(moved, [{ ...A, path: '/dia-trees/a' }])
      assert.deepStrictEqual((yield* rows(ledger)).map((entry) => entry.info.path).sort(), [
        '/dia-trees/a',
        '/dia-trees/b',
        '/dia-trees/d',
        '/elsewhere/c'
      ])
    }).pipe(Effect.scoped, Effect.provide(platform))
  )
})
