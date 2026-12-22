import {
  WorktreeCreateError,
  WorktreeKept,
  WorktreeReattachError,
  WorktreeReleased
} from '@dia/plugin'
import { makeGit } from '@dia-plugin/dia-git/git'
import { assert, describe, it } from '@effect/vitest'
import type { WorktreeInfo } from '@shared/domain/pane'
import {
  Context,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Option,
  Path,
  PlatformError,
  Ref,
  Result,
  Sink,
  Stream
} from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { TestClock } from 'effect/testing'
import { LeftoverDeletionRefused, WorktreeNotDiscarded } from './calls'
import { type GitCommands, LeftOnDisk, makeGitOps, slugify } from './git-ops'

class TestGitOps extends Context.Service<TestGitOps, GitCommands>()('TestGitOps') {}

const PANE_ID = 'aaaaaaaa-0000-4000-8000-000000000001'

const WORKTREES_ROOT = '/worktrees'

const OWNER = { paneId: PANE_ID, label: 'Tab: repo' }

type Registered = ReadonlyArray<string> | 'unavailable'

function makeFakeSpawner(
  exitCodeFor: (command: ChildProcess.Command) => number,
  registeredNow: () => Registered,
  statusOutput: string
): ChildProcessSpawner.ChildProcessSpawner['Service'] {
  const unused = () => Effect.die('not used by makeGit')
  const text = (value: string) => Stream.encodeText(Stream.make(value))
  return ChildProcessSpawner.make((command) => {
    const isWorktreeList = argsOf(command)[0] === 'worktree' && argsOf(command)[1] === 'list'
    const registeredWorktrees = isWorktreeList ? registeredNow() : []
    if (isWorktreeList && registeredWorktrees === 'unavailable') {
      return Effect.fail(
        PlatformError.systemError({
          _tag: 'NotFound',
          module: 'ChildProcess',
          method: 'spawn',
          description: 'git is not available'
        })
      )
    }
    const listing =
      isWorktreeList && registeredWorktrees !== 'unavailable'
        ? registeredWorktrees.map((path) => `worktree ${path}\nHEAD abc\n`).join('\n')
        : ''
    const stdout = argsOf(command)[0] === 'status' ? statusOutput : listing
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.sync(() => ChildProcessSpawner.ExitCode(exitCodeFor(command))),
        isRunning: Effect.succeed(false),
        kill: unused,
        stdin: Sink.drain,
        stdout: text(stdout),
        stderr: text(''),
        all: text(stdout),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: unused()
      })
    )
  })
}

function argsOf(command: ChildProcess.Command): ReadonlyArray<string> {
  if (!ChildProcess.isStandardCommand(command)) throw new Error('expected a StandardCommand')
  return command.args
}

interface TestSetupOptions {
  readonly worktreeExists?: boolean
  readonly registeredWorktrees?: Registered | (() => Registered)
  readonly directoryEntries?: ReadonlyArray<string>
  readonly remove?: FileSystem.FileSystem['remove']
  readonly readDirectory?: FileSystem.FileSystem['readDirectory']
  readonly worktreesFolder?: Effect.Effect<string>
  readonly statusOutput?: string
  readonly realPath?: FileSystem.FileSystem['realPath']
}

function makeTestSetup(
  exitCodeFor: (command: ChildProcess.Command) => number,
  {
    worktreeExists = false,
    registeredWorktrees = [],
    directoryEntries = [],
    statusOutput = '',
    realPath,
    remove = () => Effect.die('remove not expected'),
    worktreesFolder = Effect.succeed(WORKTREES_ROOT),
    readDirectory = () =>
      worktreeExists
        ? Effect.succeed([...directoryEntries])
        : Effect.fail(
            PlatformError.systemError({
              _tag: 'NotFound',
              module: 'FileSystem',
              method: 'readDirectory'
            })
          )
  }: TestSetupOptions = {}
): {
  readonly capturedLogs: ReadonlyArray<unknown>
  readonly testLayer: Layer.Layer<TestGitOps>
  readonly loggerLayer: Layer.Layer<never>
} {
  const spawnerLayer = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    makeFakeSpawner(
      exitCodeFor,
      () =>
        typeof registeredWorktrees === 'function' ? registeredWorktrees() : registeredWorktrees,
      statusOutput
    )
  )
  const fsLayer = FileSystem.layerNoop({
    exists: () => Effect.succeed(worktreeExists),
    readDirectory,
    remove,
    ...(realPath === undefined ? {} : { realPath })
  })

  const capturedLogs: unknown[] = []
  const captureLogger = Logger.make(({ message }) => {
    capturedLogs.push(...(Array.isArray(message) ? message : [message]))
  })

  const testLayer = Layer.provide(
    Layer.effect(
      TestGitOps,
      Effect.flatMap(makeGit, (git) => makeGitOps(worktreesFolder, git))
    ),
    Layer.mergeAll(spawnerLayer, fsLayer, Path.layer)
  )
  const loggerLayer = Logger.layer([captureLogger], { mergeWithExisting: true })

  return { capturedLogs, testLayer, loggerLayer }
}

const WORKTREE_INFO: WorktreeInfo = {
  path: '/repo/.dia/worktrees/pane-1',
  branch: `dia/${PANE_ID}`,
  sourceRepo: '/repo'
}

const isRevParse = (command: ChildProcess.Command): boolean => argsOf(command)[0] === 'rev-parse'
const isWorktreeAdd = (command: ChildProcess.Command): boolean =>
  argsOf(command)[0] === 'worktree' && argsOf(command)[1] === 'add'

describe('makeGitOps', () => {
  it.effect('createWorktree provisions a friendly dia/<slug> branch and matching directory', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      // rev-parse exits non-zero => the generated branch is free; the add then succeeds.
      const { testLayer, loggerLayer } = makeTestSetup((command) => {
        commands.push(command)
        return isRevParse(command) ? 1 : 0
      })

      const info = yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        return yield* gitOps.createWorktree('/repo', OWNER, Option.none())
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      const addCommands = commands.filter(isWorktreeAdd)
      assert.strictEqual(addCommands.length, 1)
      const addArgs = argsOf(addCommands[0])
      assert.deepStrictEqual(addArgs.slice(0, 3), ['worktree', 'add', info.path])
      // -b makes this the create incantation (not a reattach); the slug is not the pane UUID.
      assert.strictEqual(addArgs[3], '-b')
      assert.strictEqual(addArgs[4], info.branch)
      assert.match(info.branch, /^dia\/\d{6}-[0-9a-f]{8}$/)
      assert.notStrictEqual(info.branch, `dia/${PANE_ID}`)
      assert.strictEqual(info.sourceRepo, '/repo')
      const slug = info.branch.slice('dia/'.length)
      assert.isTrue(info.path.endsWith(slug))
      assert.isTrue(info.path.includes('worktrees'))
    })
  )

  it.effect('createWorktree regenerates the slug when the branch is already taken', () =>
    Effect.gen(function* () {
      let revParseCalls = 0
      const commands: ChildProcess.Command[] = []
      // First candidate's branch already exists (rev-parse exits 0); the next is free.
      const { testLayer, loggerLayer } = makeTestSetup((command) => {
        commands.push(command)
        if (isRevParse(command)) {
          revParseCalls++
          return revParseCalls === 1 ? 0 : 1
        }
        return 0
      })

      const info = yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        return yield* gitOps.createWorktree('/repo', OWNER, Option.none())
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.strictEqual(revParseCalls, 2)
      const addCommands = commands.filter(isWorktreeAdd)
      assert.strictEqual(addCommands.length, 1)
      // The single add uses the second (free) candidate, matching the returned info.
      assert.strictEqual(argsOf(addCommands[0])[4], info.branch)
    })
  )

  it.effect('createWorktree skips a slug whose directory already exists on disk', () =>
    Effect.gen(function* () {
      // Every branch is free (rev-parse exits 1), yet fs.exists reports every directory present,
      // so each candidate is still rejected on the directory clash before its branch is checked.
      let revParseCalls = 0
      const commands: ChildProcess.Command[] = []
      const { testLayer, loggerLayer } = makeTestSetup(
        (command) => {
          commands.push(command)
          if (isRevParse(command)) {
            revParseCalls++
            return 1
          }
          return 0
        },
        { worktreeExists: true }
      )

      yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        return yield* gitOps.createWorktree('/repo', OWNER, Option.none())
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      // A directory clash is caught before the branch check, so rev-parse is never reached.
      assert.strictEqual(revParseCalls, 0)
      // No slug survived the loop, so the only add is the hex-suffixed fallback (exactly one).
      assert.strictEqual(commands.filter(isWorktreeAdd).length, 1)
    })
  )

  describe('createWorktree from a base branch', () => {
    const isRemoteGetUrl = (command: ChildProcess.Command) =>
      argsOf(command)[0] === 'remote' && argsOf(command)[1] === 'get-url'
    const isFetch = (command: ChildProcess.Command) => argsOf(command)[0] === 'fetch'

    const createFrom = (base: string, exitCodeFor: (command: ChildProcess.Command) => number) => {
      const commands: ChildProcess.Command[] = []
      const { testLayer, loggerLayer } = makeTestSetup((command) => {
        commands.push(command)
        return exitCodeFor(command)
      })
      return Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        yield* gitOps.createWorktree('/repo', OWNER, Option.none(), base)
        return commands.map(argsOf)
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))
    }

    it.effect('fetches the base branch remote, then starts the branch from the base', () =>
      Effect.gen(function* () {
        const commands = yield* createFrom('origin/main', (command) =>
          isRevParse(command) ? 1 : 0
        )

        const fetchAt = commands.findIndex((args) => args[0] === 'fetch')
        const addAt = commands.findIndex((args) => args[0] === 'worktree' && args[1] === 'add')
        assert.deepStrictEqual(commands[fetchAt], ['fetch', '--prune', 'origin'])
        assert.isTrue(fetchAt < addAt)
        assert.strictEqual(commands[addAt].at(-1), 'origin/main')
      })
    )

    it.effect('fetches nothing when the base names a local branch', () =>
      Effect.gen(function* () {
        const commands = yield* createFrom('feature/login', (command) =>
          isRevParse(command) ? 1 : isRemoteGetUrl(command) ? 2 : 0
        )

        assert.isFalse(commands.some((args) => args[0] === 'fetch'))
        assert.strictEqual(
          commands.find((args) => args[0] === 'worktree' && args[1] === 'add')?.at(-1),
          'feature/login'
        )
      })
    )

    it.effect('still creates the worktree when the fetch fails', () =>
      Effect.gen(function* () {
        const commands = yield* createFrom('origin/main', (command) =>
          isRevParse(command) ? 1 : isFetch(command) ? 128 : 0
        )

        assert.isTrue(commands.some((args) => args[0] === 'worktree' && args[1] === 'add'))
      })
    )
  })

  it.effect('createWorktree fails with WorktreeCreateError on non-zero exit', () =>
    Effect.gen(function* () {
      // rev-parse non-zero (branch free) so a slug is accepted; the add then fails.
      const { testLayer, loggerLayer } = makeTestSetup((command) => (isRevParse(command) ? 1 : 1))

      const result = yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        return yield* gitOps.createWorktree('/repo', OWNER, Option.none())
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer), Effect.result)

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, WorktreeCreateError)
      }
    })
  )

  const RELEASED_INFO: WorktreeInfo = {
    path: `${WORKTREES_ROOT}/pane-1`,
    branch: `dia/${PANE_ID}`,
    sourceRepo: '/repo'
  }
  const busy = PlatformError.systemError({
    _tag: 'Busy',
    module: 'FileSystem',
    method: 'remove',
    description: 'EBUSY: resource busy or locked'
  })
  const isWorktreeRemove = (command: ChildProcess.Command): boolean => {
    const args = argsOf(command)
    return args.includes('worktree') && args.includes('remove')
  }
  const isFsmonitorStop = (command: ChildProcess.Command): boolean =>
    argsOf(command)[0] === 'fsmonitor--daemon' && argsOf(command)[1] === 'stop'
  const listedBeforeOnly = () => {
    let listings = 0
    return () => (++listings === 1 ? [RELEASED_INFO.path] : [])
  }
  const failingRemove = (exitCode: number) => (command: ChildProcess.Command) =>
    isWorktreeRemove(command) ? exitCode : 0

  const withGitOps = <A, E = never>(
    setup: ReturnType<typeof makeTestSetup>,
    use: (gitOps: GitCommands) => Effect.Effect<A, E>
  ) =>
    Effect.gen(function* () {
      const gitOps = yield* TestGitOps
      const running = yield* Effect.forkChild(use(gitOps))
      yield* TestClock.adjust(Duration.seconds(10))
      return yield* Fiber.join(running)
    }).pipe(Effect.provide(setup.testLayer), Effect.provide(setup.loggerLayer))

  it.effect('releaseWorktree stops the fsmonitor daemon, then removes with it disabled', () =>
    Effect.gen(function* () {
      const commands: Array<ReadonlyArray<string>> = []
      const setup = makeTestSetup((command) => {
        commands.push(argsOf(command))
        return 0
      })

      yield* withGitOps(setup, (gitOps) => gitOps.releaseWorktree(RELEASED_INFO, PANE_ID))

      const stop = commands.findIndex((args) => args[0] === 'fsmonitor--daemon')
      const remove = commands.findIndex((args) => args.includes('remove'))
      assert.deepStrictEqual(
        [stop !== -1 && stop < remove, commands[remove]?.slice(0, 4)],
        [true, ['-c', 'core.fsmonitor=false', 'worktree', 'remove']]
      )
    })
  )

  it.effect('releaseWorktree releases a worktree git removed', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(() => 0, { registeredWorktrees: [RELEASED_INFO.path] })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, WorktreeReleased.make({}))
    })
  )

  it.effect(
    'releaseWorktree deletes the whole directory once git unregistered it after a failed remove',
    () =>
      Effect.gen(function* () {
        const removed: Array<[string, boolean | undefined]> = []
        const setup = makeTestSetup(failingRemove(255), {
          worktreeExists: true,
          directoryEntries: ['src'],
          registeredWorktrees: listedBeforeOnly(),
          remove: (path, options) =>
            Effect.sync(() => void removed.push([path, options?.recursive]))
        })

        const outcome = yield* withGitOps(setup, (gitOps) =>
          gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
        )

        assert.deepStrictEqual(
          [outcome, removed],
          [WorktreeReleased.make({}), [[RELEASED_INFO.path, true]]]
        )
      })
  )

  it.effect('releaseWorktree reports LeftOnDisk when the unregistered directory stays busy', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(255), {
        worktreeExists: true,
        registeredWorktrees: listedBeforeOnly(),
        remove: () => Effect.fail(busy)
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, LeftOnDisk.make({ reason: busy.message }))
    })
  )

  it.effect('releaseWorktree counts the changes of a kept tree git could not be asked about', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        directoryEntries: ['a.ts', 'b.ts'],
        registeredWorktrees: 'unavailable',
        statusOutput: ' M a.ts\0?? b.ts\0'
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, WorktreeKept.make({ changedFiles: 2 }))
    })
  )

  it.effect('releaseWorktree keeps a worktree git still lists after the remove failed', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        directoryEntries: ['src'],
        registeredWorktrees: [RELEASED_INFO.path]
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, WorktreeKept.make({ changedFiles: 0 }))
    })
  )

  it.effect(
    'releaseWorktree keeps a worktree when git cannot be asked after the failed remove',
    () =>
      Effect.gen(function* () {
        let listings = 0
        const setup = makeTestSetup(failingRemove(255), {
          worktreeExists: true,
          directoryEntries: ['src'],
          registeredWorktrees: () => (++listings === 1 ? [RELEASED_INFO.path] : 'unavailable')
        })

        const outcome = yield* withGitOps(setup, (gitOps) =>
          gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
        )

        assert.deepStrictEqual(outcome, WorktreeKept.make({ changedFiles: 0 }))
      })
  )

  it.effect('releaseWorktree keeps a directory git never listed that still has files', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        directoryEntries: ['notes.txt']
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, WorktreeKept.make({ changedFiles: 0 }))
    })
  )

  it.effect(
    'releaseWorktree deletes an empty directory git never listed, retrying while busy',
    () =>
      Effect.gen(function* () {
        let attempts = 0
        const setup = makeTestSetup(failingRemove(128), {
          worktreeExists: true,
          remove: () => Effect.suspend(() => (++attempts < 3 ? Effect.fail(busy) : Effect.void))
        })

        const outcome = yield* withGitOps(setup, (gitOps) =>
          gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
        )

        assert.deepStrictEqual([outcome, attempts], [WorktreeReleased.make({}), 3])
      })
  )

  it.effect('releaseWorktree reports LeftOnDisk when an empty unlisted directory stays busy', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        remove: () => Effect.fail(busy)
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.strictEqual(outcome._tag, 'LeftOnDisk')
    })
  )

  it.effect('releaseWorktree stops deleting and keeps the directory once files appear in it', () =>
    Effect.gen(function* () {
      let reads = 0
      let removes = 0
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        readDirectory: () => Effect.sync(() => (++reads === 1 ? [] : ['notes.txt'])),
        remove: () => Effect.sync(() => ++removes).pipe(Effect.andThen(Effect.fail(busy)))
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual([outcome, removes], [WorktreeKept.make({ changedFiles: 0 }), 1])
    })
  )

  it.effect('releaseWorktree releases a directory that is already gone', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(failingRemove(128))

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.releaseWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual(outcome, WorktreeReleased.make({}))
    })
  )

  it.effect(
    'forceRemoveWorktree fails with WorktreeNotDiscarded and deletes nothing when git refuses',
    () =>
      Effect.gen(function* () {
        const setup = makeTestSetup(failingRemove(128), {
          worktreeExists: true,
          registeredWorktrees: [RELEASED_INFO.path]
        })

        const outcome = yield* withGitOps(setup, (gitOps) =>
          Effect.result(gitOps.forceRemoveWorktree(RELEASED_INFO, PANE_ID))
        )

        assert.deepStrictEqual(
          outcome,
          Result.fail(
            new WorktreeNotDiscarded({
              path: RELEASED_INFO.path,
              reason: 'git worktree remove --force exited with code 128'
            })
          )
        )
      })
  )

  it.effect('forceRemoveWorktree deletes the directory once git no longer lists it', () =>
    Effect.gen(function* () {
      const removed: Array<string> = []
      const setup = makeTestSetup(failingRemove(128), {
        worktreeExists: true,
        remove: (path) => Effect.sync(() => void removed.push(path))
      })

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.forceRemoveWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual([outcome, removed], [WorktreeReleased.make({}), [RELEASED_INFO.path]])
    })
  )

  it.effect('forceRemoveWorktree stops the fsmonitor daemon before removing', () =>
    Effect.gen(function* () {
      const commands: Array<ChildProcess.Command> = []
      const setup = makeTestSetup((command) => {
        commands.push(command)
        return 0
      })

      yield* withGitOps(setup, (gitOps) => gitOps.forceRemoveWorktree(RELEASED_INFO, PANE_ID))

      assert.isTrue(
        commands.findIndex(isFsmonitorStop) < commands.findIndex(isWorktreeRemove) &&
          commands.some(isFsmonitorStop)
      )
    })
  )

  const deletion = (info: WorktreeInfo, options: TestSetupOptions) => {
    const removed: Array<string> = []
    const setup = makeTestSetup(() => 0, {
      worktreeExists: true,
      remove: (path) => Effect.sync(() => void removed.push(path)),
      ...options
    })
    return withGitOps(setup, (gitOps) =>
      gitOps.deleteWorktreeDirectory(info).pipe(Effect.result)
    ).pipe(Effect.map((result) => ({ result, removed })))
  }

  const refusal = (info: WorktreeInfo, reason: string) =>
    Result.fail(new LeftoverDeletionRefused({ path: info.path, reason }))

  it.effect('deleteWorktreeDirectory deletes an unlisted worktree directory', () =>
    Effect.gen(function* () {
      const { result, removed } = yield* deletion(RELEASED_INFO, {})

      assert.deepStrictEqual([result, removed], [Result.succeed(undefined), [RELEASED_INFO.path]])
    })
  )

  it.effect(
    'deleteWorktreeDirectory deletes a worktree in a folder other than the current one',
    () =>
      Effect.gen(function* () {
        const elsewhere = { ...RELEASED_INFO, path: '/elsewhere/wt/pane-1' }

        const { result, removed } = yield* deletion(elsewhere, {})

        assert.deepStrictEqual([result, removed], [Result.succeed(undefined), [elsewhere.path]])
      })
  )

  it.effect('deleteWorktreeDirectory refuses the source repository itself', () =>
    Effect.gen(function* () {
      const repo = { ...RELEASED_INFO, path: RELEASED_INFO.sourceRepo }

      const { result, removed } = yield* deletion(repo, {})

      assert.deepStrictEqual(
        [result, removed],
        [refusal(repo, "The folder is the project's repository or contains it"), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory refuses a folder that contains the source repository', () =>
    Effect.gen(function* () {
      const parent = { ...RELEASED_INFO, path: `${RELEASED_INFO.sourceRepo}/src/../..` }

      const { result, removed } = yield* deletion(parent, {})

      assert.deepStrictEqual(
        [result, removed],
        [refusal(parent, "The folder is the project's repository or contains it"), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory refuses a filesystem root', () =>
    Effect.gen(function* () {
      const fsRoot = { ...RELEASED_INFO, path: '/', sourceRepo: 'D:/repo' }

      const { result, removed } = yield* deletion(fsRoot, {})

      assert.deepStrictEqual(
        [result, removed],
        [refusal(fsRoot, 'The folder is the root of a drive'), []]
      )
    })
  )

  const expandShortNames: FileSystem.FileSystem['realPath'] = (value) =>
    Effect.succeed(value.replace('/WORKTR~1', WORKTREES_ROOT).replace('/REPO~1', '/repo'))

  it.effect('deleteWorktreeDirectory refuses a directory git lists under its long name', () =>
    Effect.gen(function* () {
      const shortName = { ...RELEASED_INFO, path: '/WORKTR~1/pane-1' }

      const { result, removed } = yield* deletion(shortName, {
        registeredWorktrees: [RELEASED_INFO.path],
        realPath: expandShortNames
      })

      assert.deepStrictEqual(
        [result, removed],
        [refusal(shortName, 'git still lists this worktree'), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory refuses the source repository named by its short name', () =>
    Effect.gen(function* () {
      const repoShortName = { ...RELEASED_INFO, path: '/REPO~1' }

      const { result, removed } = yield* deletion(repoShortName, { realPath: expandShortNames })

      assert.deepStrictEqual(
        [result, removed],
        [refusal(repoShortName, "The folder is the project's repository or contains it"), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory refuses a directory git still lists', () =>
    Effect.gen(function* () {
      const { result, removed } = yield* deletion(RELEASED_INFO, {
        registeredWorktrees: [`${RELEASED_INFO.path}/`]
      })

      assert.deepStrictEqual(
        [result, removed],
        [refusal(RELEASED_INFO, 'git still lists this worktree'), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory refuses when git cannot be asked and the repo exists', () =>
    Effect.gen(function* () {
      const { result, removed } = yield* deletion(RELEASED_INFO, {
        registeredWorktrees: 'unavailable'
      })

      assert.deepStrictEqual(
        [result, removed],
        [refusal(RELEASED_INFO, 'Could not ask git whether it still lists this worktree'), []]
      )
    })
  )

  it.effect('deleteWorktreeDirectory deletes when the source repository no longer exists', () =>
    Effect.gen(function* () {
      const { result, removed } = yield* deletion(RELEASED_INFO, {
        worktreeExists: false,
        registeredWorktrees: 'unavailable'
      })

      assert.deepStrictEqual([result, removed], [Result.succeed(undefined), [RELEASED_INFO.path]])
    })
  )

  it.effect('deleteWorktreeDirectory stops retrying once git lists the path again', () =>
    Effect.gen(function* () {
      let listings = 0
      const attempts: Array<string> = []
      const busy = PlatformError.systemError({
        _tag: 'Busy',
        module: 'FileSystem',
        method: 'remove'
      })

      const { result } = yield* deletion(RELEASED_INFO, {
        registeredWorktrees: () => (++listings === 1 ? [] : [RELEASED_INFO.path]),
        remove: (path) =>
          Effect.sync(() => void attempts.push(path)).pipe(Effect.andThen(Effect.fail(busy)))
      })

      assert.deepStrictEqual(
        [result, attempts],
        [refusal(RELEASED_INFO, 'git still lists this worktree'), [RELEASED_INFO.path]]
      )
    })
  )

  it.effect('forceRemoveWorktree deletes the directory once a prune unregisters it', () =>
    Effect.gen(function* () {
      let pruned = false
      const removed: Array<string> = []
      const setup = makeTestSetup(
        (command) => {
          const args = argsOf(command)
          if (args[0] === 'worktree' && args[1] === 'prune') pruned = true
          return isWorktreeRemove(command) ? 128 : 0
        },
        {
          worktreeExists: true,
          registeredWorktrees: () => (pruned ? [] : [RELEASED_INFO.path]),
          remove: (path) => Effect.sync(() => void removed.push(path))
        }
      )

      const outcome = yield* withGitOps(setup, (gitOps) =>
        gitOps.forceRemoveWorktree(RELEASED_INFO, PANE_ID)
      )

      assert.deepStrictEqual([outcome, removed], [WorktreeReleased.make({}), [RELEASED_INFO.path]])
    })
  )

  const reattach = (setup: ReturnType<typeof makeTestSetup>, info: WorktreeInfo = WORKTREE_INFO) =>
    Effect.gen(function* () {
      const gitOps = yield* TestGitOps
      return yield* gitOps.reattachWorktree(info, PANE_ID)
    }).pipe(Effect.provide(setup.testLayer), Effect.provide(setup.loggerLayer))

  it.effect('reattachWorktree checks out the existing branch without -b or -B', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const setup = makeTestSetup((command) => {
        commands.push(command)
        return 0
      })

      const info = yield* reattach(setup)

      assert.deepStrictEqual(info, WORKTREE_INFO)
      const addCommands = commands.filter(isWorktreeAdd)
      assert.strictEqual(addCommands.length, 1)
      assert.deepStrictEqual(argsOf(addCommands[0]), [
        'worktree',
        'add',
        WORKTREE_INFO.path,
        WORKTREE_INFO.branch
      ])
    })
  )

  it.effect('reattachWorktree fails with WorktreeReattachError when git worktree add fails', () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        reattach(makeTestSetup((command) => (isWorktreeAdd(command) ? 128 : 0)))
      )

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, WorktreeReattachError)
        assert.strictEqual(result.failure.cause, 'git worktree add exited with code 128')
      }
    })
  )

  it.effect('reattachWorktree reports a deleted branch and adds no worktree', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const setup = makeTestSetup((command) => {
        commands.push(command)
        return isRevParse(command) ? 1 : 0
      })

      const result = yield* Effect.result(reattach(setup))

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.strictEqual(result.failure.cause, `Branch ${WORKTREE_INFO.branch} no longer exists`)
      }
      assert.strictEqual(commands.filter(isWorktreeAdd).length, 0)
    })
  )

  it.effect('reattachWorktree reports any other rev-parse exit code as it is', () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        reattach(makeTestSetup((command) => (isRevParse(command) ? 128 : 0)))
      )

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.strictEqual(result.failure.cause, 'git rev-parse exited with code 128')
      }
    })
  )

  it.effect('reattachWorktree no-ops when the path is a registered worktree', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const setup = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        {
          worktreeExists: true,
          registeredWorktrees: ['/repo', WORKTREE_INFO.path],
          directoryEntries: ['file.ts']
        }
      )

      const info = yield* reattach(setup)

      assert.deepStrictEqual(info, WORKTREE_INFO)
      assert.strictEqual(commands.filter(isWorktreeAdd).length, 0)
      const logs = setup.capturedLogs.map((log) => String(log))
      assert.isTrue(logs.some((log) => log.includes('Reused the worktree, which is still on disk')))
    })
  )

  it.effect('reattachWorktree matches a registered path written with backslashes', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const windowsInfo: WorktreeInfo = {
        ...WORKTREE_INFO,
        path: String.raw`C:\dia\worktrees\pane-1`
      }
      const setup = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        { worktreeExists: true, registeredWorktrees: ['c:/dia/worktrees/pane-1'] }
      )

      yield* reattach(setup, windowsInfo)

      assert.strictEqual(commands.filter(isWorktreeAdd).length, 0)
    })
  )

  it.effect('reattachWorktree matches a registered path given by its short name', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const shortName: WorktreeInfo = { ...WORKTREE_INFO, path: '/repo/.dia/WORKTR~1/pane-1' }
      const setup = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        {
          worktreeExists: true,
          registeredWorktrees: ['/repo', WORKTREE_INFO.path],
          directoryEntries: ['file.ts'],
          realPath: (value) => Effect.succeed(value.replace('/WORKTR~1/', '/worktrees/'))
        }
      )

      const result = yield* Effect.result(reattach(setup, shortName))

      assert.deepStrictEqual(
        [result, commands.filter(isWorktreeAdd).length],
        [Result.succeed(shortName), 0]
      )
    })
  )

  it.effect(
    'reattachWorktree re-adds the worktree into an existing empty unregistered directory',
    () =>
      Effect.gen(function* () {
        const commands: ChildProcess.Command[] = []
        const setup = makeTestSetup(
          (command) => {
            commands.push(command)
            return 0
          },
          { worktreeExists: true, registeredWorktrees: ['/repo'] }
        )

        const info = yield* reattach(setup)

        assert.deepStrictEqual(info, WORKTREE_INFO)
        const addCommands = commands.filter(isWorktreeAdd)
        assert.strictEqual(addCommands.length, 1)
        assert.deepStrictEqual(argsOf(addCommands[0]).slice(0, 4), [
          'worktree',
          'add',
          WORKTREE_INFO.path,
          WORKTREE_INFO.branch
        ])
      })
  )

  it.effect('reattachWorktree refuses to reuse a non-empty unregistered directory', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const setup = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        {
          worktreeExists: true,
          registeredWorktrees: ['/repo'],
          directoryEntries: ['notes.txt']
        }
      )

      const result = yield* Effect.result(reattach(setup))

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, WorktreeReattachError)
      }
      assert.strictEqual(commands.filter(isWorktreeAdd).length, 0)
    })
  )

  it.effect('reattachWorktree fails without adding when the worktree list cannot be read', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const setup = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        { worktreeExists: true, registeredWorktrees: 'unavailable', directoryEntries: ['a.ts'] }
      )

      const result = yield* Effect.result(reattach(setup))

      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.instanceOf(result.failure, WorktreeReattachError)
      }
      assert.strictEqual(commands.filter(isWorktreeAdd).length, 0)
    })
  )
})

describe('slugify', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    [
      'lowercases and replaces other characters with hyphens',
      'Fix Login: redirect_loop',
      'fix-login-redirect-loop'
    ],
    ['collapses runs of hyphens and symbols', 'a --- b !!! c', 'a-b-c'],
    ['trims leading and trailing hyphens', '--Hello--', 'hello'],
    ['returns empty when no letter or digit remains', '!!! ???', ''],
    ['drops non-ASCII letters', 'café au lait', 'caf-au-lait']
  ]
  for (const [name, input, expected] of cases) {
    it(name, () => assert.strictEqual(slugify(input), expected))
  }

  it('cuts at 40 characters without leaving a trailing hyphen', () => {
    const slug = slugify(`${'a'.repeat(39)} bbbbbb`)
    assert.deepStrictEqual([slug.length, slug.endsWith('-')], [39, false])
  })

  it('keeps exactly 40 characters when the text is longer', () => {
    assert.strictEqual(slugify('a'.repeat(60)).length, 40)
  })
})

describe('createWorktree with a name hint', () => {
  const create = (hint: string, exitCodeFor: (command: ChildProcess.Command) => number) =>
    Effect.gen(function* () {
      const { testLayer, loggerLayer } = makeTestSetup(exitCodeFor)
      return yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        return yield* gitOps.createWorktree('/repo', OWNER, Option.some(hint))
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))
    })

  it.effect('names the branch and directory after the slugified hint', () =>
    Effect.gen(function* () {
      const info = yield* create('Fix login redirect', (command) => (isRevParse(command) ? 1 : 0))

      assert.deepStrictEqual(
        [info.branch, info.path.endsWith('fix-login-redirect')],
        ['dia/fix-login-redirect', true]
      )
    })
  )

  it.effect('appends four hex digits when the branch already exists', () =>
    Effect.gen(function* () {
      let revParseCalls = 0
      const info = yield* create('Fix login', (command) => {
        if (!isRevParse(command)) return 0
        revParseCalls++
        return revParseCalls === 1 ? 0 : 1
      })

      assert.match(info.branch, /^dia\/fix-login-[0-9a-f]{4}$/)
    })
  )

  it.effect('falls back to a generated name when the hint has no letter or digit', () =>
    Effect.gen(function* () {
      const info = yield* create('!!!', (command) => (isRevParse(command) ? 1 : 0))

      assert.match(info.branch, /^dia\/\d{6}-[0-9a-f]{8}$/)
    })
  )
})

describe('makeGitOps worktree folder', () => {
  it.effect('creates each worktree in the folder current at its createWorktree call', () =>
    Effect.gen(function* () {
      const folder = yield* Ref.make('/one')
      const { testLayer, loggerLayer } = makeTestSetup((command) => (isRevParse(command) ? 1 : 0), {
        worktreesFolder: Ref.get(folder)
      })

      const paths = yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        const first = yield* gitOps.createWorktree('/repo', OWNER, Option.some('first'))
        yield* Ref.set(folder, '/two')
        const second = yield* gitOps.createWorktree('/repo', OWNER, Option.some('second'))
        return [first.path, second.path]
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(paths, ['/one/first', '/two/second'])
    })
  )

  it.effect('releases a worktree at its recorded path after the folder has changed', () =>
    Effect.gen(function* () {
      const commands: ChildProcess.Command[] = []
      const { testLayer, loggerLayer } = makeTestSetup(
        (command) => {
          commands.push(command)
          return 0
        },
        { worktreesFolder: Effect.succeed('/two') }
      )
      const createdInOldFolder: WorktreeInfo = {
        path: '/one/first',
        branch: 'dia/first',
        sourceRepo: '/repo'
      }

      yield* Effect.gen(function* () {
        const gitOps = yield* TestGitOps
        yield* gitOps.releaseWorktree(createdInOldFolder, PANE_ID)
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      const removes = commands
        .map(argsOf)
        .filter((args) => args.includes('worktree') && args.includes('remove'))
      assert.deepStrictEqual(
        removes.map((args) => args.includes('/one/first')),
        [true]
      )
    })
  )
})
