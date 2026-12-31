import type { Git } from '@dia-plugin/dia-git/git'
import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Fiber, FileSystem, Option, Path, type Scope } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { TestClock } from 'effect/testing'
import {
  Failed,
  FastForwarded,
  HeadDetached,
  LocalCommits,
  NoDefaultBranch,
  NoRemote,
  OffDefaultBranch,
  Skipped,
  ThreadRunning,
  TrackedChanges,
  UpToDate
} from './calls'
import { FETCH_TIMED_OUT, FETCH_TIMEOUT, syncCheckout } from './sync-checkout'

const IDLE = Effect.succeed(false)
const BUSY = Effect.succeed(true)

const run = (directory: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.exitCode(ChildProcess.make('git', [...args]).pipe(ChildProcess.setCwd(directory)))
  )

const IDENTITY = ['-c', 'user.name=dia', '-c', 'user.email=dia@example.com']

const commit = (directory: string, file: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.writeFileString(path.join(directory, file), content)
    yield* run(directory, ['add', '-A'])
    yield* run(directory, [...IDENTITY, 'commit', '--quiet', '-m', file])
  })

const head = (git: Git, directory: string) =>
  Effect.map(
    git.resolveCommit(directory, 'HEAD'),
    Option.getOrElse(() => '')
  )

/**
 * An upstream repository on `main` and a clone of it, the checkout under test, whose `origin` is
 * the upstream and whose `origin/HEAD` is `origin/main`.
 */
const checkout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* makeGit
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkout-sync-' })
  const upstream = path.join(root, 'upstream')
  const clone = path.join(root, 'clone')
  yield* fs.makeDirectory(upstream)
  yield* run(upstream, ['init', '--quiet', '-b', 'main'])
  yield* commit(upstream, 'a.txt', 'one\n')
  yield* run(root, ['clone', '--quiet', upstream, clone])
  yield* Effect.addFinalizer(() =>
    Effect.all([git.stopFsmonitor(upstream), git.stopFsmonitor(clone)]).pipe(Effect.ignore)
  )
  return { fs, path, git, upstream, clone }
})

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('syncCheckout', { timeout: 30_000 }, () => {
  it.live('fast-forwards a clean checkout to the commits origin has, and reports how many', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* commit(upstream, 'c.txt', 'three\n')

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, FastForwarded.make({ commits: 2 }))
        assert.strictEqual(yield* head(git, clone), yield* head(git, upstream))
      })
    )
  )

  it.live('reports up to date when origin has nothing new', () =>
    live(
      Effect.gen(function* () {
        const { git, clone } = yield* checkout

        assert.deepStrictEqual(yield* syncCheckout(git, clone, IDLE), UpToDate.make({}))
      })
    )
  )

  it.live('leaves a checkout with a tracked change where it was', () =>
    live(
      Effect.gen(function* () {
        const { fs, path, git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* fs.writeFileString(path.join(clone, 'a.txt'), 'edited\n')
        const before = yield* head(git, clone)

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: TrackedChanges.make({}) }))
        assert.strictEqual(yield* head(git, clone), before)
      })
    )
  )

  it.live('syncs a checkout whose only changes are untracked files', () =>
    live(
      Effect.gen(function* () {
        const { fs, path, git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* fs.writeFileString(path.join(clone, 'notes.txt'), 'mine\n')

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, FastForwarded.make({ commits: 1 }))
      })
    )
  )

  it.live('leaves a checkout that a busy run works in where it was', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        const before = yield* head(git, clone)

        const outcome = yield* syncCheckout(git, clone, BUSY)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: ThreadRunning.make({}) }))
        assert.strictEqual(yield* head(git, clone), before)
      })
    )
  )

  it.live('fetches but does not move a checkout on another branch', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* run(clone, ['switch', '--quiet', '-c', 'feature-x'])
        const before = yield* head(git, clone)

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(
          outcome,
          Skipped.make({
            reason: OffDefaultBranch.make({ branch: 'feature-x', defaultBranch: 'main' })
          })
        )
        assert.strictEqual(yield* head(git, clone), before)
        assert.strictEqual(
          yield* head(git, upstream),
          Option.getOrElse(yield* git.resolveCommit(clone, 'origin/main'), () => '')
        )
      })
    )
  )

  it.live('leaves a checkout with commits origin lacks where it was, and counts them', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* commit(clone, 'local.txt', 'local\n')
        const before = yield* head(git, clone)

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: LocalCommits.make({ ahead: 1 }) }))
        assert.strictEqual(yield* head(git, clone), before)
      })
    )
  )

  it.live('leaves a checkout with no branch checked out where it was', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* commit(upstream, 'b.txt', 'two\n')
        yield* run(clone, ['switch', '--quiet', '--detach'])

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: HeadDetached.make({}) }))
      })
    )
  )

  it.live('skips a checkout whose origin/HEAD is not set', () =>
    live(
      Effect.gen(function* () {
        const { git, clone } = yield* checkout
        yield* run(clone, ['config', 'remote.origin.followRemoteHEAD', 'never'])
        yield* run(clone, ['remote', 'set-head', 'origin', '--delete'])

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: NoDefaultBranch.make({}) }))
      })
    )
  )

  it.live('creates a missing origin/HEAD and fast-forwards the checkout', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* run(clone, ['remote', 'set-head', 'origin', '--delete'])
        yield* commit(upstream, 'b.txt', 'two\n')

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, FastForwarded.make({ commits: 1 }))
        assert.deepStrictEqual(yield* git.remoteHead(clone, 'origin'), Option.some('origin/main'))
      })
    )
  )

  it.live('skips a checkout whose origin/HEAD names a branch origin deleted', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream, clone } = yield* checkout
        yield* run(upstream, ['branch', '--quiet', '-m', 'main', 'trunk'])

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.deepStrictEqual(outcome, Skipped.make({ reason: NoDefaultBranch.make({}) }))
      })
    )
  )

  it.live('reports a repository without an origin remote as having no remote', () =>
    live(
      Effect.gen(function* () {
        const { git, upstream } = yield* checkout

        assert.deepStrictEqual(yield* syncCheckout(git, upstream, IDLE), NoRemote.make({}))
      })
    )
  )

  it.live('reports a fetch that git cannot complete as failed', () =>
    live(
      Effect.gen(function* () {
        const { path, git, clone } = yield* checkout
        yield* run(clone, ['remote', 'set-url', 'origin', path.join(clone, 'missing')])

        const outcome = yield* syncCheckout(git, clone, IDLE)

        assert.strictEqual(outcome._tag, 'Failed')
        assert.include(outcome._tag === 'Failed' ? outcome.message : '', 'git fetch')
      })
    )
  )

  it.live(
    'reports an untracked file the fast-forward would overwrite as failed, and keeps it',
    () =>
      live(
        Effect.gen(function* () {
          const { fs, path, git, upstream, clone } = yield* checkout
          yield* commit(upstream, 'b.txt', 'theirs\n')
          const untracked = path.join(clone, 'b.txt')
          yield* fs.writeFileString(untracked, 'mine\n')
          const before = yield* head(git, clone)

          const outcome = yield* syncCheckout(git, clone, IDLE)

          assert.strictEqual(outcome._tag, 'Failed')
          assert.strictEqual(yield* head(git, clone), before)
          assert.strictEqual(yield* fs.readFileString(untracked), 'mine\n')
        })
      )
  )
})

describe('syncCheckout fetch timeout', () => {
  const hangingFetch = {
    remoteUrl: () => Effect.succeedSome('https://example.com/repo.git'),
    fetch: () => Effect.never
  } as unknown as Git

  it.effect('reports a fetch that runs past the timeout as failed', () =>
    Effect.gen(function* () {
      const fiber = yield* syncCheckout(hangingFetch, '/repo', IDLE).pipe(Effect.forkChild)
      yield* TestClock.adjust(FETCH_TIMEOUT)

      assert.deepStrictEqual(yield* Fiber.join(fiber), Failed.make({ message: FETCH_TIMED_OUT }))
    })
  )

  it.effect('reports creating origin/HEAD that runs past the timeout as failed', () =>
    Effect.gen(function* () {
      const hangingRemoteHead = {
        remoteUrl: () => Effect.succeedSome('https://example.com/repo.git'),
        fetch: () => Effect.void,
        createMissingRemoteHead: () => Effect.never
      } as unknown as Git
      const fiber = yield* syncCheckout(hangingRemoteHead, '/repo', IDLE).pipe(Effect.forkChild)
      yield* TestClock.adjust(FETCH_TIMEOUT)

      assert.deepStrictEqual(yield* Fiber.join(fiber), Failed.make({ message: FETCH_TIMED_OUT }))
    })
  )
})
