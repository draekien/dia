import type { Project, RunDirectory, RunInfo } from '@dia/plugin'
import { ProjectId } from '@dia/plugin'
import { NodeFileSystem, NodePath } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Scope,
  Stream
} from 'effect'
import { SqlClient } from 'effect/sql'
import { TestClock } from 'effect/testing'
import { openDatabase } from '../../src/host/services/database'
import { type BatchRecord, makeBatchStore } from './batches'
import {
  HoldingAfterFailure,
  HoldingForSetup,
  NotHolding,
  type ProjectScripts,
  type ScriptBatchView,
  ScriptId,
  type ScriptTrigger,
  type ThreadScript
} from './calls'
import { makeLifecycle, TEARDOWN_TIMEOUT } from './lifecycle'
import { threadScriptsMigrations } from './migrations'
import type { ScriptPlace } from './runner'

const PROJECT_DIR = 'C:/projects/shop'
const WORKTREE_DIR = 'C:/trees/shop-1'
const RUN_ID = '50000000-0000-4000-8000-000000000001'

const project: Project = {
  projectId: ProjectId.make('20000000-0000-4000-8000-000000000001'),
  directory: PROJECT_DIR,
  directoryKey: PROJECT_DIR,
  displayName: 'shop',
  isGitRepo: true
}

const worktreeRun: RunDirectory = {
  runId: RUN_ID,
  projectDirectory: PROJECT_DIR,
  directory: WORKTREE_DIR,
  worktree: Option.some({ path: WORKTREE_DIR, branch: 'dia/shop-1', sourceRepo: PROJECT_DIR })
}

const checkoutRun: RunDirectory = {
  runId: RUN_ID,
  projectDirectory: PROJECT_DIR,
  directory: PROJECT_DIR,
  worktree: Option.none()
}

const runInfo: RunInfo = {
  runId: RUN_ID,
  cwd: WORKTREE_DIR,
  sourceDirectory: PROJECT_DIR,
  model: 'claude-sonnet-5',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default',
  sessionId: Option.none(),
  status: 'idle',
  live: true
}

let scriptCount = 0
const script = (
  name: string,
  trigger: ScriptTrigger,
  options: { readonly worktreeOnly?: boolean } = {}
): ThreadScript => {
  scriptCount += 1
  return {
    id: ScriptId.make(`10000000-0000-4000-8000-${String(scriptCount).padStart(12, '0')}`),
    name,
    command: `${name.toLowerCase()}-command`,
    worktreeOnly: options.worktreeOnly ?? false,
    trigger
  }
}

const blocking = (onFailure: 'Stop' | 'Continue' = 'Stop') =>
  ({ _tag: 'BlockingSetup', onFailure }) as const
const asyncSetup = { _tag: 'AsyncSetup' } as const
const teardown = { _tag: 'Teardown' } as const

interface FakeProcess {
  readonly command: string
  readonly place: ScriptPlace
  readonly exit: Deferred.Deferred<number>
}

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)

const harness = (scripts: ProjectScripts, missing: ReadonlySet<string> = new Set()) =>
  Effect.gen(function* () {
    const pluginScope = yield* Scope.make()
    const sql = yield* openDatabase(':memory:', threadScriptsMigrations).pipe(
      Scope.provide(pluginScope)
    )
    const batches = yield* makeBatchStore.pipe(Effect.provideService(SqlClient.SqlClient, sql))
    const started = yield* Queue.unbounded<FakeProcess>()
    const events: Array<string> = []
    const items: Array<string> = []
    const terminalsOpened: Array<{ command: string; env: Record<string, string> }> = []
    let ids = 0
    let live = true
    const lifecycle = yield* makeLifecycle({
      runs: {
        holdRun: (runId, options) =>
          Effect.acquireRelease(
            Effect.sync(() => events.push(`hold ${runId} ${options?.failure ?? 'plain'}`)),
            () => Effect.sync(() => events.push(`release ${runId} ${options?.failure ?? 'plain'}`))
          ).pipe(Effect.asVoid),
        list: Effect.sync(() => [{ ...runInfo, live }])
      },
      projectOf: (directory) =>
        Effect.succeed(directory === PROJECT_DIR ? Option.some(project) : Option.none()),
      scriptsOf: () => Effect.succeed(scripts),
      batches,
      runner: {
        run: (command, place, onOutput) =>
          Effect.gen(function* () {
            const exit = yield* Deferred.make<number>()
            events.push(`start ${command}`)
            yield* Queue.offer(started, { command, place, exit })
            yield* onOutput(`output of ${command}\n`)
            return yield* Deferred.await(exit)
          }).pipe(Effect.onInterrupt(() => Effect.sync(() => events.push(`kill ${command}`))))
      },
      addItem: (_runId, itemId) => Effect.sync(() => items.push(itemId)),
      newId: Effect.sync(() => {
        ids += 1
        return `id-${ids}`
      }),
      pathExists: (path) => Effect.succeed(!missing.has(path)),
      openTerminal: (_runId, command, env) =>
        Effect.sync(() => {
          terminalsOpened.push({ command, env })
          return `terminal-${terminalsOpened.length}`
        }),
      stopTerminal: (terminalId) => Effect.sync(() => events.push(`stop ${terminalId}`))
    }).pipe(Scope.provide(pluginScope))

    const runScope = yield* Scope.make()
    const awaitBatch = (batchId: string, done: (record: BatchRecord) => boolean) =>
      batches
        .follow(batchId)
        .pipe(Stream.filter(done), Stream.runHead, Effect.map(Option.getOrThrow))
    const stateOf = (record: BatchRecord, name: string) =>
      record.batch.scripts.find((run) => run.name === name)?.state._tag
    const awaitState = (batchId: string, name: string, tag: string) =>
      awaitBatch(batchId, (record) => stateOf(record, name) === tag)
    const viewOf = (batchId: string) =>
      lifecycle.follow(batchId).pipe(Stream.runHead, Effect.map(Option.getOrThrow))
    const viewUntil = (batchId: string, done: (view: ScriptBatchView) => boolean) =>
      lifecycle
        .follow(batchId)
        .pipe(Stream.filter(done), Stream.runHead, Effect.map(Option.getOrThrow))

    return {
      lifecycle,
      batches,
      events,
      items,
      terminalsOpened,
      next: Queue.take(started),
      created: (directory: RunDirectory) =>
        lifecycle.hook
          .opened(directory)
          .pipe(
            Effect.andThen(lifecycle.hook.directoryCreated(directory)),
            Scope.provide(runScope)
          ),
      createdWithoutOpen: (directory: RunDirectory) =>
        lifecycle.hook.directoryCreated(directory).pipe(Scope.provide(runScope)),
      reopen: (directory: RunDirectory) =>
        Effect.gen(function* () {
          const scope = yield* Scope.make()
          live = true
          yield* lifecycle.hook.opened(directory).pipe(Scope.provide(scope))
          return scope
        }),
      closeScope: (scope: Scope.Closeable) =>
        Scope.close(scope, Exit.void).pipe(Effect.andThen(Effect.sync(() => (live = false)))),
      closeRun: Scope.close(runScope, Exit.void).pipe(
        Effect.andThen(Effect.sync(() => (live = false)))
      ),
      closePlugin: Scope.close(pluginScope, Exit.void),
      awaitBatch,
      awaitState,
      stateOf,
      viewOf,
      viewUntil
    }
  }).pipe(Effect.provide(platform))

const FIRST_BATCH = 'dia-thread-scripts:id-1'
const SECOND_BATCH = 'dia-thread-scripts:id-2'

describe('thread scripts lifecycle', () => {
  it.effect(
    'holds the queue while a blocking setup script runs and releases it once it exits 0',
    () =>
      Effect.gen(function* () {
        const install = script('Install', blocking())
        const t = yield* harness([install])

        yield* t.created(worktreeRun)
        assert.deepStrictEqual(t.items, [FIRST_BATCH])
        assert.deepStrictEqual(t.events, [`hold ${RUN_ID} plain`])

        const process = yield* t.next
        yield* Deferred.succeed(process.exit, 0)
        const record = yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptSucceeded')

        assert.deepStrictEqual(t.events, [
          `hold ${RUN_ID} plain`,
          'start install-command',
          `release ${RUN_ID} plain`
        ])
        assert.strictEqual(record.output[install.id], 'output of install-command\n')
      })
  )

  it.effect('skips a worktree-only script in a project-checkout thread and runs the others', () =>
    Effect.gen(function* () {
      const t = yield* harness([
        script('Env', asyncSetup, { worktreeOnly: true }),
        script('Lint', asyncSetup)
      ])

      yield* t.created(checkoutRun)
      const process = yield* t.next
      const record = yield* t.awaitBatch(FIRST_BATCH, () => true)

      assert.strictEqual(process.command, 'lint-command')
      assert.deepStrictEqual(
        record.batch.scripts.map((run) => run.name),
        ['Lint']
      )
    })
  )

  it.effect('runs a worktree-only script in a worktree thread', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Env', asyncSetup, { worktreeOnly: true })])

      yield* t.created(worktreeRun)
      const process = yield* t.next

      assert.strictEqual(process.command, 'env-command')
    })
  )

  it.effect('adds no batch when no setup script applies', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Env', asyncSetup, { worktreeOnly: true })])

      yield* t.created(checkoutRun)

      assert.deepStrictEqual(t.items, [])
      assert.deepStrictEqual(t.events, [])
    })
  )

  it.effect(
    'a Stop failure skips the later scripts and swaps the plain hold for a failed one',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([
          script('Install', blocking('Stop')),
          script('Seed', blocking()),
          script('Watch', asyncSetup)
        ])

        yield* t.created(worktreeRun)
        yield* Deferred.succeed((yield* t.next).exit, 1)
        const record = yield* t.awaitState(FIRST_BATCH, 'Seed', 'ScriptSkipped')
        const view = yield* t.viewUntil(FIRST_BATCH, (v) => v.hold._tag === 'HoldingAfterFailure')

        assert.deepStrictEqual(
          record.batch.scripts.map((run) => run.state),
          [
            { _tag: 'ScriptFailed', exitCode: 1 },
            { _tag: 'ScriptSkipped' },
            { _tag: 'ScriptSkipped' }
          ]
        )
        assert.deepStrictEqual(t.events, [
          `hold ${RUN_ID} plain`,
          'start install-command',
          `hold ${RUN_ID} Setup failed: Install (exit 1)`,
          `release ${RUN_ID} plain`
        ])
        assert.deepStrictEqual(view.hold, HoldingAfterFailure.make({ scriptName: 'Install' }))
        assert.isTrue(view.canRetry)
      })
  )

  it.effect(
    'keeps the plain setup hold while a later blocking script runs after a Continue failure',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([
          script('Install', blocking('Continue')),
          script('Seed', blocking())
        ])
        yield* t.created(worktreeRun)

        yield* Deferred.succeed((yield* t.next).exit, 1)
        yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
        yield* t.awaitState(FIRST_BATCH, 'Seed', 'ScriptRunning')

        assert.deepStrictEqual((yield* t.viewOf(FIRST_BATCH)).hold, HoldingForSetup.make({}))
      })
  )

  it.effect('keeps the plain setup hold after the user stops a Continue script', () =>
    Effect.gen(function* () {
      const install = script('Install', blocking('Continue'))
      const t = yield* harness([install, script('Seed', blocking())])
      yield* t.created(worktreeRun)
      yield* t.next

      yield* t.lifecycle.stopScript(FIRST_BATCH, install.id)
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptStopped')
      yield* t.awaitState(FIRST_BATCH, 'Seed', 'ScriptRunning')

      assert.deepStrictEqual((yield* t.viewOf(FIRST_BATCH)).hold, HoldingForSetup.make({}))
    })
  )

  it.effect('names the Stop script that holds the thread after an earlier Continue failure', () =>
    Effect.gen(function* () {
      const t = yield* harness([
        script('Install', blocking('Continue')),
        script('Seed', blocking('Stop'))
      ])
      yield* t.created(worktreeRun)

      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* Deferred.succeed((yield* t.next).exit, 2)
      const view = yield* t.viewUntil(FIRST_BATCH, (v) => v.hold._tag === 'HoldingAfterFailure')

      assert.deepStrictEqual(view.hold, HoldingAfterFailure.make({ scriptName: 'Seed' }))
    })
  )

  it.effect('Send anyway releases the failed hold', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking('Stop'))])
      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* t.viewUntil(FIRST_BATCH, (v) => v.hold._tag === 'HoldingAfterFailure')

      yield* t.lifecycle.sendAnyway(FIRST_BATCH)

      assert.strictEqual(t.events.at(-1), `release ${RUN_ID} Setup failed: Install (exit 1)`)
      assert.deepStrictEqual((yield* t.viewOf(FIRST_BATCH)).hold, NotHolding.make({}))
    })
  )

  it.effect('Retry releases the failed hold when the failed script was removed from settings', () =>
    Effect.gen(function* () {
      const scripts = [script('Install', blocking('Stop'))]
      const t = yield* harness(scripts)
      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
      scripts.length = 0

      yield* t.lifecycle.retrySetup(FIRST_BATCH)

      assert.strictEqual(t.events.at(-1), `release ${RUN_ID} Setup failed: Install (exit 1)`)
      assert.deepStrictEqual(t.items, [FIRST_BATCH])
    })
  )

  it.effect('a Continue failure runs the next script', () =>
    Effect.gen(function* () {
      const t = yield* harness([
        script('Install', blocking('Continue')),
        script('Seed', blocking())
      ])

      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 2)
      const second = yield* t.next

      assert.strictEqual(second.command, 'seed-command')
    })
  )

  it.effect(
    'releases the plain hold after the last blocking script while an async one runs on',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([script('Install', blocking()), script('Watch', asyncSetup)])

        yield* t.created(worktreeRun)
        yield* Deferred.succeed((yield* t.next).exit, 0)
        yield* t.next
        yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptSucceeded')

        assert.include(t.events, `release ${RUN_ID} plain`)
        assert.strictEqual(
          t.stateOf(yield* t.awaitBatch(FIRST_BATCH, () => true), 'Watch'),
          'ScriptRunning'
        )
      })
  )

  it.effect('Stop kills a running script and records it stopped', () =>
    Effect.gen(function* () {
      const watch = script('Watch', asyncSetup)
      const t = yield* harness([watch])
      yield* t.created(worktreeRun)
      yield* t.next
      yield* t.awaitState(FIRST_BATCH, 'Watch', 'ScriptRunning')

      yield* t.lifecycle.stopScript(FIRST_BATCH, watch.id)
      yield* t.awaitState(FIRST_BATCH, 'Watch', 'ScriptStopped')

      assert.include(t.events, 'kill watch-command')
    })
  )

  it.effect(
    'Retry reruns from the failed script in a new batch, holding before the old hold is released',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([script('Deps', blocking()), script('Install', blocking('Stop'))])
        yield* t.created(worktreeRun)
        yield* Deferred.succeed((yield* t.next).exit, 0)
        yield* Deferred.succeed((yield* t.next).exit, 1)
        yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
        t.events.length = 0

        yield* t.lifecycle.retrySetup(FIRST_BATCH)
        const rerun = yield* t.next

        assert.strictEqual(rerun.command, 'install-command')
        assert.deepStrictEqual(t.items, [FIRST_BATCH, SECOND_BATCH])
        assert.deepStrictEqual(t.events.slice(0, 2), [
          `hold ${RUN_ID} plain`,
          `release ${RUN_ID} Setup failed: Install (exit 1)`
        ])
        assert.isFalse((yield* t.viewOf(FIRST_BATCH)).canRetry)
      })
  )

  it.effect('ending stops a running async setup script before teardown starts', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Watch', asyncSetup), script('Clean', teardown)])
      yield* t.created(worktreeRun)
      yield* t.next
      yield* t.awaitState(FIRST_BATCH, 'Watch', 'ScriptRunning')

      const ending = yield* Effect.forkChild(t.lifecycle.hook.ending(worktreeRun))
      const clean = yield* t.next
      yield* Deferred.succeed(clean.exit, 0)
      yield* Fiber.join(ending)

      assert.deepStrictEqual(t.events, [
        'start watch-command',
        'kill watch-command',
        'start clean-command'
      ])
      assert.strictEqual(
        t.stateOf(yield* t.awaitBatch(FIRST_BATCH, () => true), 'Watch'),
        'ScriptStopped'
      )
    })
  )

  it.effect(
    'kills a teardown script after two minutes, records it timed out and runs the next',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([script('Stop db', teardown), script('Clean', teardown)])

        const ending = yield* Effect.forkChild(t.lifecycle.hook.ending(worktreeRun))
        yield* t.next
        yield* TestClock.adjust(TEARDOWN_TIMEOUT)
        yield* Deferred.succeed((yield* t.next).exit, 0)
        yield* Fiber.join(ending)
        const record = yield* t.awaitBatch(FIRST_BATCH, () => true)

        assert.deepStrictEqual(
          record.batch.scripts.map((run) => [run.state._tag, run.durationMs]),
          [
            ['ScriptTimedOut', Duration.toMillis(TEARDOWN_TIMEOUT)],
            ['ScriptSucceeded', 0]
          ]
        )
        assert.include(t.events, 'kill stop db-command')
      })
  )

  it.effect('runs no teardown when the thread directory is gone', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Clean', teardown)], new Set([WORKTREE_DIR]))

      yield* t.lifecycle.hook.ending(worktreeRun)

      assert.deepStrictEqual(t.items, [])
    })
  )

  it.effect('ending stops the terminals the Run button opened for the thread', () =>
    Effect.gen(function* () {
      const lint = script('Lint', { _tag: 'ManualOnly' })
      const t = yield* harness([lint])
      yield* t.lifecycle.runInTerminal(RUN_ID, lint.id)

      yield* t.lifecycle.hook.ending(worktreeRun)

      assert.deepStrictEqual(t.events, ['stop terminal-1'])
    })
  )

  it.effect('the Run button opens a terminal with the thread environment', () =>
    Effect.gen(function* () {
      const lint = script('Lint', { _tag: 'ManualOnly' })
      const t = yield* harness([lint])

      yield* t.lifecycle.runInTerminal(RUN_ID, lint.id)

      assert.deepStrictEqual(t.terminalsOpened, [
        {
          command: 'lint-command',
          env: {
            DIA_PROJECT_ROOT: PROJECT_DIR,
            DIA_THREAD_ID: RUN_ID,
            DIA_WORKTREE_PATH: WORKTREE_DIR
          }
        }
      ])
    })
  )

  it.effect(
    'closing the plugin mid-batch records the unfinished scripts stopped and releases the hold',
    () =>
      Effect.gen(function* () {
        const t = yield* harness([script('Install', blocking()), script('Seed', blocking())])
        yield* t.created(worktreeRun)
        yield* t.next
        yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptRunning')

        yield* t.closePlugin

        const record = yield* t.batches.get(FIRST_BATCH).pipe(Effect.map(Option.getOrThrow))
        assert.deepStrictEqual(
          record.batch.scripts.map((run) => run.state._tag),
          ['ScriptStopped', 'ScriptStopped']
        )
        assert.include(t.events, `release ${RUN_ID} plain`)
      })
  )

  it.effect('closing the run stops its setup batch and releases its hold', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking())])
      yield* t.created(worktreeRun)
      yield* t.next

      yield* t.closeRun
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptStopped')

      assert.deepStrictEqual(t.events, [
        `hold ${RUN_ID} plain`,
        'start install-command',
        'kill install-command',
        `release ${RUN_ID} plain`
      ])
    })
  )

  it.effect('a Retry after the thread reopened stops when the thread closes again', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking())])
      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
      yield* t.closeRun
      const reopened = yield* t.reopen(worktreeRun)
      t.events.length = 0

      yield* t.lifecycle.retrySetup(FIRST_BATCH)
      yield* t.next
      yield* t.closeScope(reopened)
      yield* t.awaitState(SECOND_BATCH, 'Install', 'ScriptStopped')

      assert.deepStrictEqual(t.events, [
        `hold ${RUN_ID} plain`,
        'start install-command',
        'kill install-command',
        `release ${RUN_ID} plain`
      ])
    })
  )

  it.effect('a Retry after the thread closed, with no reopen, starts nothing', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking())])
      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
      yield* t.closeRun
      t.events.length = 0

      yield* t.lifecycle.retrySetup(FIRST_BATCH)

      assert.deepStrictEqual(t.events, [])
      assert.deepStrictEqual(t.items, [FIRST_BATCH])
    })
  )

  it.effect('a setup batch for a thread that is not open records its scripts stopped', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking()), script('Seed', blocking())])

      yield* t.createdWithoutOpen(worktreeRun)
      const record = yield* t.awaitBatch(FIRST_BATCH, (candidate) =>
        candidate.batch.scripts.every((run) => run.state._tag === 'ScriptStopped')
      )

      assert.strictEqual(record.batch.scripts.length, 2)
      assert.deepStrictEqual(t.events, [`hold ${RUN_ID} plain`, `release ${RUN_ID} plain`])
    })
  )

  it.effect('closing an earlier open of a reopened thread leaves its Retry running', () =>
    Effect.gen(function* () {
      const t = yield* harness([script('Install', blocking())])
      yield* t.created(worktreeRun)
      yield* Deferred.succeed((yield* t.next).exit, 1)
      yield* t.awaitState(FIRST_BATCH, 'Install', 'ScriptFailed')
      const reopened = yield* t.reopen(worktreeRun)
      yield* t.lifecycle.retrySetup(FIRST_BATCH)
      yield* t.next
      t.events.length = 0

      yield* t.closeRun

      assert.notInclude(t.events, 'kill install-command')
      assert.strictEqual(
        (yield* t.viewOf(SECOND_BATCH)).batch.scripts[0]?.state._tag,
        'ScriptRunning'
      )
      yield* t.closeScope(reopened)
    })
  )
})
