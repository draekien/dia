import type { RunDirectory, RunLifecycleHook, Runs } from '@dia-plugin/dia-runs/runs'
import { TerminalOpenError } from '@dia-plugin/dia-terminals/terminals'
import type { Project, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import {
  Array as Arr,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import type { BatchStore } from './batches'
import {
  type BatchPhase,
  HoldingAfterFailure,
  HoldingForSetup,
  isUnfinished,
  NotHolding,
  type ProjectScripts,
  type ScriptBatch,
  ScriptBatchView,
  ScriptFailed,
  type ScriptRun,
  ScriptRunning,
  type ScriptRunState,
  ScriptSkipped,
  ScriptStopped,
  ScriptSucceeded,
  ScriptTimedOut,
  ScriptWaiting,
  THREAD_SCRIPTS_PLUGIN,
  type ThreadScript
} from './calls'
import {
  placeOfDirectory,
  placeOfRun,
  type ScriptPlace,
  type ScriptRunner,
  scriptEnvironment
} from './runner'

/** How long one teardown script may run before it is killed and recorded as timed out. */
export const TEARDOWN_TIMEOUT = Duration.minutes(2)

const STOP_RECORD_LIMIT = Duration.seconds(1)

/** What the thread scripts lifecycle reads and drives outside this plugin. */
export interface LifecycleDeps {
  readonly runs: Pick<Runs, 'holdRun' | 'list'>
  /** The user project registered at `directory`, if any. */
  readonly projectOf: (directory: string) => Effect.Effect<Option.Option<Project>>
  /** Project `projectId`'s saved scripts. */
  readonly scriptsOf: (projectId: ProjectId) => Effect.Effect<ProjectScripts>
  readonly batches: BatchStore
  readonly runner: ScriptRunner
  /** Adds the transcript item of batch `itemId` to run `runId`'s conversation. */
  readonly addItem: (runId: string, itemId: string) => Effect.Effect<void>
  /** A new unique id. */
  readonly newId: Effect.Effect<string>
  readonly pathExists: (path: string) => Effect.Effect<boolean>
  /** Opens a terminal of run `runId` running `command` with `env`, returning its terminal id. */
  readonly openTerminal: (
    runId: string,
    command: string,
    env: Record<string, string>
  ) => Effect.Effect<string, TerminalOpenError>
  readonly stopTerminal: (terminalId: string) => Effect.Effect<void>
}

/** The thread scripts of each run: when they run, their holds on the run's queue, and the user's controls. */
export interface ThreadScriptsLifecycle {
  /** The hook to add with `Runs.addLifecycleHook`. */
  readonly hook: RunLifecycleHook
  /** Batch `batchId` as its transcript item shows it, now and after each change. */
  readonly follow: (batchId: string) => Stream.Stream<ScriptBatchView>
  /** See the `RetrySetup` call. */
  readonly retrySetup: (batchId: string) => Effect.Effect<void>
  /** See the `SendAnyway` call. */
  readonly sendAnyway: (batchId: string) => Effect.Effect<void>
  /** See the `StopScript` call. */
  readonly stopScript: (batchId: string, scriptId: string) => Effect.Effect<void>
  /** See the `RunScriptInTerminal` call. */
  readonly runInTerminal: (
    runId: string,
    scriptId: string
  ) => Effect.Effect<void, TerminalOpenError>
}

interface Hold {
  readonly runId: string
  readonly scope: Scope.Closeable
  readonly reason: typeof HoldingForSetup.Type | typeof HoldingAfterFailure.Type
}

interface SetupFailure {
  readonly script: ThreadScript
  readonly state: ScriptRunState
}

const NO_HOLD = NotHolding.make({})

interface LifecycleState {
  readonly holds: ReadonlyMap<string, Hold>
  readonly superseded: ReadonlySet<string>
}

const isSetup = (script: ThreadScript) =>
  script.trigger._tag === 'BlockingSetup' || script.trigger._tag === 'AsyncSetup'

const runsAt = (place: ScriptPlace) => (script: ThreadScript) =>
  !script.worktreeOnly || Option.isSome(place.worktreePath)

const setupScriptsFor = (scripts: ProjectScripts, place: ScriptPlace) =>
  scripts.filter((script) => isSetup(script) && runsAt(place)(script))

const teardownScriptsFor = (scripts: ProjectScripts, place: ScriptPlace) =>
  scripts.filter((script) => script.trigger._tag === 'Teardown' && runsAt(place)(script))

const isRetryable = (state: ScriptRunState) =>
  state._tag === 'ScriptFailed' || state._tag === 'ScriptStopped' || state._tag === 'ScriptSkipped'

const canRetry = (batch: ScriptBatch) =>
  batch.phase === 'Setup' &&
  batch.scripts.some((run) => isRetryable(run.state)) &&
  !batch.scripts.some((run) => isUnfinished(run.state))

const failureText = (script: ThreadScript, state: ScriptRunState) =>
  `Setup failed: ${script.name} (${state._tag === 'ScriptFailed' ? `exit ${state.exitCode}` : 'stopped'})`

const waiting = (script: ThreadScript): ScriptRun => ({
  scriptId: script.id,
  name: script.name,
  command: script.command,
  state: ScriptWaiting.make({})
})

const stateOf = (exit: Exit.Exit<Option.Option<number>>): ScriptRunState =>
  Exit.match(exit, {
    onFailure: () => ScriptStopped.make({}),
    onSuccess: Option.match({
      onNone: () => ScriptTimedOut.make({}),
      onSome: (exitCode) =>
        exitCode === 0 ? ScriptSucceeded.make({}) : ScriptFailed.make({ exitCode })
    })
  })

const runningKey = (batchId: string, scriptId: string) => `${batchId}\u0000${scriptId}`

/**
 * Builds the thread scripts lifecycle. Batches run in the provided scope; closing it stops every
 * running script, records it `ScriptStopped` and releases every hold.
 */
export const makeLifecycle = (deps: LifecycleDeps) =>
  Effect.gen(function* () {
    const { batches, runner, runs } = deps
    const pluginScope = yield* Effect.scope
    const state = yield* SubscriptionRef.make<LifecycleState>({
      holds: new Map(),
      superseded: new Set()
    })
    const setupFibers = new Map<string, Set<Fiber.Fiber<void>>>()
    const liveRuns = new Map<string, Scope.Scope>()
    const running = new Map<string, Fiber.Fiber<Option.Option<number>>>()
    const terminalsOf = new Map<string, Set<string>>()
    const retryLock = yield* Semaphore.make(1)

    const swapHold = (batchId: string, next: Option.Option<Hold>) =>
      Effect.gen(function* () {
        const previous = yield* SubscriptionRef.modify(state, (current) => {
          const holds = new Map(current.holds)
          const found = holds.get(batchId)
          Option.match(next, {
            onNone: () => holds.delete(batchId),
            onSome: (hold) => holds.set(batchId, hold)
          })
          return [Option.fromUndefinedOr(found), { ...current, holds }]
        })
        if (Option.isSome(previous)) yield* Scope.close(previous.value.scope, Exit.void)
      })

    const openHold = (batchId: string, runId: string, failure: Option.Option<SetupFailure>) =>
      Effect.gen(function* () {
        const text = Option.map(failure, ({ script, state }) => failureText(script, state))
        const reason = Option.match(failure, {
          onNone: () => HoldingForSetup.make({}),
          onSome: ({ script }) => HoldingAfterFailure.make({ scriptName: script.name })
        })
        const scope = yield* Scope.fork(pluginScope)
        yield* runs
          .holdRun(
            runId,
            Option.match(text, { onNone: () => ({}), onSome: (failure) => ({ failure }) })
          )
          .pipe(Scope.provide(scope))
        yield* swapHold(batchId, Option.some({ runId, scope, reason }))
        yield* Effect.logInfo('Holding a thread for its setup scripts', {
          batchId,
          runId,
          reason: reason._tag,
          failure: Option.getOrUndefined(text)
        })
      })

    const releaseHold = (batchId: string) =>
      swapHold(batchId, Option.none()).pipe(
        Effect.tap(() => Effect.logDebug('Released a setup hold', { batchId }))
      )

    const createBatch = (
      place: ScriptPlace,
      phase: BatchPhase,
      scripts: ReadonlyArray<ThreadScript>
    ) =>
      Effect.gen(function* () {
        const batchId = `${THREAD_SCRIPTS_PLUGIN}:${yield* deps.newId}`
        const runs = scripts.map(waiting)
        if (!Arr.isReadonlyArrayNonEmpty(runs)) return Option.none<string>()
        yield* batches.create({ batchId, runId: place.runId, phase, scripts: runs })
        yield* deps.addItem(place.runId, batchId)
        return Option.some(batchId)
      })

    const runOne = (
      batchId: string,
      place: ScriptPlace,
      script: ThreadScript,
      limit: Option.Option<Duration.Duration>
    ) =>
      Effect.gen(function* () {
        yield* batches.setState(batchId, script.id, ScriptRunning.make({}))
        const process = runner.run(script.command, place, (text) =>
          batches.appendOutput(batchId, script.id, text)
        )
        const limited = Option.match(limit, {
          onNone: () => Effect.map(process, Option.some),
          onSome: (duration) => Effect.timeoutOption(process, duration)
        })
        const key = runningKey(batchId, script.id)
        const [elapsed, exit] = yield* Effect.timed(
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(limited)
            running.set(key, fiber)
            return yield* Fiber.await(fiber).pipe(
              Effect.ensuring(Effect.sync(() => running.delete(key)))
            )
          })
        )
        const finished = stateOf(exit)
        const durationMs = Duration.toMillis(elapsed)
        yield* batches.setState(batchId, script.id, finished, durationMs)
        yield* Effect.logInfo('A thread script finished', {
          batchId,
          script: script.name,
          state: finished._tag,
          durationMs
        })
        return finished
      })

    const recordStopped = (batchId: string) =>
      Effect.gen(function* () {
        const record = yield* batches.get(batchId)
        if (Option.isNone(record)) return
        for (const run of record.value.batch.scripts) {
          if (isUnfinished(run.state)) {
            yield* batches.setState(batchId, run.scriptId, ScriptStopped.make({}))
          }
        }
        yield* Effect.logInfo('Stopped the unfinished scripts of a batch', { batchId })
      }).pipe(Effect.timeout(STOP_RECORD_LIMIT), Effect.ignore)

    const runSetup = (batchId: string, place: ScriptPlace, scripts: ReadonlyArray<ThreadScript>) =>
      Effect.gen(function* () {
        const lastBlocking = Arr.findLastIndex(
          scripts,
          (script) => script.trigger._tag === 'BlockingSetup'
        )
        const asyncScripts: Array<Fiber.Fiber<ScriptRunState>> = []
        for (const [index, script] of scripts.entries()) {
          if (script.trigger._tag !== 'BlockingSetup') {
            asyncScripts.push(
              yield* Effect.forkChild(runOne(batchId, place, script, Option.none()))
            )
            continue
          }
          const finished = yield* runOne(batchId, place, script, Option.none())
          if (finished._tag !== 'ScriptSucceeded' && script.trigger.onFailure === 'Stop') {
            for (const skipped of scripts.slice(index + 1)) {
              yield* batches.setState(batchId, skipped.id, ScriptSkipped.make({}))
            }
            yield* openHold(batchId, place.runId, Option.some({ script, state: finished }))
            break
          }
          if (Option.contains(lastBlocking, index)) yield* releaseHold(batchId)
        }
        yield* Fiber.awaitAll(asyncScripts)
      }).pipe(Effect.onInterrupt(() => recordStopped(batchId)))

    const startSetup = (
      place: ScriptPlace,
      scripts: ReadonlyArray<ThreadScript>,
      replaces: Option.Option<string>
    ) =>
      Effect.gen(function* () {
        const created = yield* createBatch(place, 'Setup', scripts)
        if (Option.isNone(created)) {
          if (Option.isSome(replaces)) yield* releaseHold(replaces.value)
          return
        }
        const batchId = created.value
        if (scripts.some((script) => script.trigger._tag === 'BlockingSetup')) {
          yield* openHold(batchId, place.runId, Option.none())
        }
        if (Option.isSome(replaces)) yield* releaseHold(replaces.value)
        if (!liveRuns.has(place.runId)) {
          yield* recordStopped(batchId)
          yield* releaseHold(batchId)
          return yield* Effect.logWarning(
            'Stopped a setup batch for a thread that closed while it started',
            { batchId, runId: place.runId }
          )
        }
        const fiber = yield* runSetup(batchId, place, scripts).pipe(Effect.forkIn(pluginScope))
        const fibers = setupFibers.get(place.runId) ?? new Set()
        fibers.add(fiber)
        setupFibers.set(place.runId, fibers)
        yield* Effect.logInfo('Started a thread setup batch', {
          batchId,
          runId: place.runId,
          scripts: scripts.length
        })
      })

    const stopRun = (runId: string) =>
      Effect.gen(function* () {
        const fibers = setupFibers.get(runId)
        setupFibers.delete(runId)
        if (fibers !== undefined) yield* Fiber.interruptAll(fibers)
        const { holds } = yield* SubscriptionRef.get(state)
        for (const [batchId, hold] of holds) {
          if (hold.runId === runId) yield* releaseHold(batchId)
        }
      })

    const stopTerminals = (runId: string) =>
      Effect.gen(function* () {
        const opened = terminalsOf.get(runId)
        terminalsOf.delete(runId)
        if (opened === undefined) return
        yield* Effect.forEach(opened, deps.stopTerminal, { discard: true })
        yield* Effect.logInfo('Stopped the script terminals of a thread', {
          runId,
          terminals: opened.size
        })
      })

    const projectScriptsAt = (place: ScriptPlace) =>
      Effect.gen(function* () {
        const project = yield* deps.projectOf(place.projectDirectory)
        if (Option.isNone(project)) {
          yield* Effect.logDebug('No project for a thread directory', {
            runId: place.runId,
            directory: place.projectDirectory
          })
          return []
        }
        return yield* deps.scriptsOf(project.value.projectId)
      })

    const opened = (directory: RunDirectory) =>
      Effect.gen(function* () {
        const { runId } = directory
        const scope = yield* Effect.scope
        liveRuns.set(runId, scope)
        yield* Effect.addFinalizer(() =>
          liveRuns.get(runId) === scope
            ? Effect.sync(() => liveRuns.delete(runId)).pipe(
                Effect.andThen(stopRun(runId)),
                Effect.andThen(
                  Effect.logDebug('A thread closed; stopped its setup scripts', { runId })
                )
              )
            : Effect.void
        )
        yield* Effect.logDebug('Following a live thread for its setup scripts', { runId })
      })

    const directoryCreated = (directory: RunDirectory) =>
      Effect.gen(function* () {
        const place = placeOfDirectory(directory)
        const scripts = setupScriptsFor(yield* projectScriptsAt(place), place)
        if (scripts.length === 0) return
        yield* startSetup(place, scripts, Option.none())
      })

    const teardown = (place: ScriptPlace) =>
      Effect.gen(function* () {
        if (!(yield* deps.pathExists(place.directory))) {
          return yield* Effect.logInfo('No teardown: the thread directory is gone', {
            runId: place.runId,
            directory: place.directory
          })
        }
        const scripts = teardownScriptsFor(yield* projectScriptsAt(place), place)
        const created = yield* createBatch(place, 'Teardown', scripts)
        if (Option.isNone(created)) return
        for (const script of scripts) {
          yield* runOne(created.value, place, script, Option.some(TEARDOWN_TIMEOUT))
        }
        yield* Effect.logInfo('Ran the teardown scripts of a thread', {
          runId: place.runId,
          scripts: scripts.length
        })
      })

    const ending = (directory: RunDirectory) =>
      Effect.gen(function* () {
        yield* stopRun(directory.runId)
        yield* teardown(placeOfDirectory(directory))
      }).pipe(Effect.ensuring(stopTerminals(directory.runId)))

    const follow = (batchId: string) =>
      Stream.zipLatestWith(
        batches.follow(batchId),
        SubscriptionRef.changes(state),
        (record, current) =>
          ScriptBatchView.make({
            batch: record.batch,
            output: record.output,
            canRetry: canRetry(record.batch) && !current.superseded.has(batchId),
            hold: current.holds.get(batchId)?.reason ?? NO_HOLD
          })
      )

    const retrySetup = (batchId: string) =>
      retryLock.withPermits(1)(
        Effect.gen(function* () {
          const record = yield* batches.get(batchId)
          const { superseded } = yield* SubscriptionRef.get(state)
          if (Option.isNone(record) || !canRetry(record.value.batch) || superseded.has(batchId)) {
            return yield* Effect.logWarning('Ignored a retry of a batch that cannot be retried', {
              batchId
            })
          }
          const { batch } = record.value
          const run = (yield* runs.list).find((candidate) => candidate.runId === batch.runId)
          if (run === undefined || !run.live) {
            return yield* Effect.logWarning('Ignored a retry for a thread that is not open', {
              batchId,
              runId: batch.runId
            })
          }
          const place = placeOfRun(run)
          const from = batch.scripts.findIndex((script) => isRetryable(script.state))
          const saved = yield* projectScriptsAt(place)
          const scripts = batch.scripts
            .slice(from)
            .flatMap((script) => saved.filter((candidate) => candidate.id === script.scriptId))
          yield* SubscriptionRef.update(state, (current) => ({
            ...current,
            superseded: new Set(current.superseded).add(batchId)
          }))
          yield* startSetup(place, scripts, Option.some(batchId))
        })
      )

    const sendAnyway = (batchId: string) =>
      Effect.gen(function* () {
        const { holds } = yield* SubscriptionRef.get(state)
        if (!holds.has(batchId)) {
          return yield* Effect.logWarning('Ignored Send anyway for a batch that is not holding', {
            batchId
          })
        }
        yield* releaseHold(batchId)
        yield* Effect.logInfo('Sent a thread queue before its setup finished', { batchId })
      })

    const stopScript = (batchId: string, scriptId: string) =>
      Effect.gen(function* () {
        const fiber = running.get(runningKey(batchId, scriptId))
        if (fiber === undefined) {
          return yield* Effect.logWarning('Ignored a stop of a script that is not running', {
            batchId,
            scriptId
          })
        }
        yield* Fiber.interrupt(fiber)
      })

    const runInTerminal = (runId: string, scriptId: string) =>
      Effect.gen(function* () {
        const run = (yield* runs.list).find((candidate) => candidate.runId === runId)
        if (run === undefined) {
          return yield* new TerminalOpenError({ runId, message: 'This thread no longer exists' })
        }
        const place = placeOfRun(run)
        const script = (yield* projectScriptsAt(place)).find(
          (candidate) => candidate.id === scriptId
        )
        if (script === undefined) {
          return yield* new TerminalOpenError({
            runId,
            message: "This script was removed from the project's thread scripts"
          })
        }
        const terminalId = yield* deps.openTerminal(runId, script.command, scriptEnvironment(place))
        terminalsOf.set(runId, (terminalsOf.get(runId) ?? new Set()).add(terminalId))
        yield* Effect.logInfo('Opened a terminal for a thread script', {
          runId,
          script: script.name,
          terminalId
        })
      })

    const lifecycle: ThreadScriptsLifecycle = {
      hook: { opened, directoryCreated, ending },
      follow,
      retrySetup,
      sendAnyway,
      stopScript,
      runInTerminal
    }
    return lifecycle
  })
