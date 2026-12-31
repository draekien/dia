import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import type { GitError } from '@dia-plugin/dia-git/git'
import { GitKey } from '@dia-plugin/dia-git/git'
import type { CommittedEvent } from '@dia-plugin/dia-run-events/events'
import { RunEventsKey } from '@dia-plugin/dia-run-events/run-events'
import { RunDeleted, type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import {
  Array as Arr,
  Duration,
  Effect,
  Option,
  PubSub,
  Schema,
  Stream,
  SubscriptionRef
} from 'effect'
import { type Boundary, boundaryOf } from './boundaries'
import {
  ChangesUnavailable,
  type Comparison,
  FollowRunChanges,
  FollowWorkingTreeView,
  GetFileDiff,
  NotARepository,
  type RunChanges,
  RunTurns,
  ViewUnavailable,
  type WorkingTreeChanges,
  type WorkingTreeView
} from './calls'
import { type Checkpoints, makeCheckpoints } from './checkpoints'

interface Services {
  readonly runs: Runs
  readonly checkpoints: Checkpoints
}

const isNotARepository = (error: GitError) =>
  error.stderr.toLowerCase().includes('not a git repository')

const cwdOf = (runs: Runs, runId: string) =>
  Effect.map(runs.list, (list) =>
    Option.fromNullishOr(list.find((run) => run.runId === runId)?.cwd)
  )

const record = (
  services: Services,
  recorded: PubSub.PubSub<string>,
  runId: string,
  boundary: Boundary
) =>
  Effect.gen(function* () {
    const cwd = yield* cwdOf(services.runs, runId)
    if (Option.isNone(cwd)) return
    yield* boundary._tag === 'TurnStart'
      ? services.checkpoints.beginTurn(runId, cwd.value, boundary.prompt)
      : services.checkpoints.endTurn(runId, cwd.value)
    yield* PubSub.publish(recorded, runId)
  }).pipe(
    Effect.catchTag('GitError', (error) =>
      Effect.logDebug('No turn snapshot for this run', { runId, error: error.message })
    )
  )

const startOver = (services: Services, recorded: PubSub.PubSub<string>, runId: string) =>
  Effect.gen(function* () {
    const cwd = yield* cwdOf(services.runs, runId)
    if (Option.isNone(cwd)) {
      return yield* Effect.logDebug('No turn snapshots to start over for an unknown run', { runId })
    }
    yield* services.checkpoints.forgetTurns(runId, cwd.value)
    yield* Effect.logInfo('Started the turn snapshots over after a conversation reset', { runId })
    yield* PubSub.publish(recorded, runId)
  }).pipe(
    Effect.catchTag('GitError', (error) => {
      const log = isNotARepository(error) ? Effect.logDebug : Effect.logWarning
      return log('Could not start the turn snapshots over', { runId, error: error.message })
    })
  )

const recordEach =
  (services: Services, recorded: PubSub.PubSub<string>) => (committed: CommittedEvent) =>
    committed.event._tag === 'ConversationCleared'
      ? startOver(services, recorded, committed.runId)
      : Option.match(boundaryOf(committed.event), {
          onNone: () => Effect.void,
          onSome: (boundary) => record(services, recorded, committed.runId, boundary)
        })

const SWEEP_TIMEOUT = Duration.seconds(30)

const sweep = (services: Services) =>
  Effect.gen(function* () {
    const ids = yield* services.runs.runIds
    if (Option.isNone(ids)) {
      return yield* Effect.logDebug('No sweep of deleted runs: the run rows could not be read')
    }
    const keep = new Set(ids.value)
    const runs = yield* services.runs.list
    const directories = Arr.dedupe(runs.map((run) => run.sourceDirectory))
    yield* Effect.forEach(
      directories,
      (directory) =>
        services.checkpoints.forgetAllExcept(directory, keep).pipe(
          Effect.timeout(SWEEP_TIMEOUT),
          Effect.catchTag('GitError', (error) =>
            Effect.logDebug('Could not sweep the records of deleted runs', {
              directory,
              error: error.message
            })
          ),
          Effect.catchTag('TimeoutError', () =>
            Effect.logDebug('Sweeping the records of deleted runs timed out', { directory })
          )
        ),
      { concurrency: 4, discard: true }
    )
  })

const isRunDeleted = Schema.is(RunDeleted)

const forget = (services: Services, { runId, sourceDirectory }: typeof RunDeleted.Type) =>
  services.checkpoints.forget(runId, sourceDirectory).pipe(
    Effect.catchTag('GitError', (error) =>
      Effect.logDebug('Could not delete the records of a deleted run', {
        runId,
        directory: sourceDirectory,
        error: error.message
      })
    )
  )

const NO_TURNS = RunTurns.make({ turns: [] })

const changesOf = (services: Services, runId: string) =>
  Effect.gen(function* () {
    const cwd = yield* cwdOf(services.runs, runId)
    if (Option.isNone(cwd)) return NO_TURNS
    return RunTurns.make({ turns: yield* services.checkpoints.turns(runId, cwd.value) })
  }).pipe(
    Effect.catchTag('GitError', (error) => {
      const changes: RunChanges = isNotARepository(error) ? NotARepository.make({}) : NO_TURNS
      return Effect.as(
        Effect.logDebug('Could not read turn snapshots', {
          runId,
          reported: changes._tag,
          error: error.message
        }),
        changes
      )
    })
  )

const VIEW_UNAVAILABLE = ViewUnavailable.make({})

const workingTreeOf = (services: Services, runId: string, view: WorkingTreeView) =>
  Effect.gen(function* () {
    const cwd = yield* cwdOf(services.runs, runId)
    if (Option.isNone(cwd)) {
      yield* Effect.logWarning('No working-tree view for an unknown run', { runId })
      return VIEW_UNAVAILABLE
    }
    return yield* Effect.uninterruptible(services.checkpoints.viewFiles(runId, cwd.value, view))
  }).pipe(
    Effect.catchTag('GitError', (error): Effect.Effect<WorkingTreeChanges> => {
      if (isNotARepository(error)) return Effect.succeed(NotARepository.make({}))
      return Effect.as(
        Effect.logWarning('Could not read a working-tree view', {
          runId,
          view: view._tag,
          error: error.message
        }),
        VIEW_UNAVAILABLE
      )
    })
  )

const followRun = <A>(
  services: SubscriptionRef.SubscriptionRef<Option.Option<Services>>,
  recorded: PubSub.PubSub<string>,
  runId: string,
  whenMissing: A,
  read: (services: Services) => Effect.Effect<A>
) =>
  SubscriptionRef.changes(services).pipe(
    Stream.switchMap(
      Option.match({
        onNone: () => Stream.make(whenMissing),
        onSome: (current) =>
          Stream.unwrap(
            Effect.map(PubSub.subscribe(recorded), (subscription) =>
              Stream.concat(
                Stream.make(runId),
                Stream.fromSubscription(subscription).pipe(Stream.filter((id) => id === runId))
              )
            )
          ).pipe(Stream.mapEffect(() => read(current)))
      })
    )
  )

const fileDiff = (
  provided: Option.Option<Services>,
  runId: string,
  comparison: Comparison,
  path: string,
  previousPath: string | undefined
) =>
  Effect.gen(function* () {
    if (Option.isNone(provided)) return yield* new ChangesUnavailable({ runId })
    const { runs, checkpoints } = provided.value
    const cwd = yield* cwdOf(runs, runId)
    if (Option.isNone(cwd)) return yield* new ChangesUnavailable({ runId })
    return yield* checkpoints.fileDiff(runId, cwd.value, comparison, path, previousPath)
  }).pipe(
    Effect.catchTag('GitError', (error) =>
      Effect.andThen(
        Effect.logWarning('Could not read a file diff', {
          runId,
          comparison: comparison._tag,
          error: error.message
        }),
        Effect.fail(new ChangesUnavailable({ runId }))
      )
    )
  )

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const services = yield* SubscriptionRef.make(Option.none<Services>())
    const recorded = yield* PubSub.unbounded<string>()
    yield* ctx.whenProvided([RunsKey, RunEventsKey, GitKey], ({ runs, runEvents, git }) =>
      Effect.gen(function* () {
        const current: Services = { runs, checkpoints: makeCheckpoints(git) }
        yield* Effect.acquireRelease(SubscriptionRef.set(services, Option.some(current)), () =>
          SubscriptionRef.set(services, Option.none())
        )
        const events = yield* runEvents.subscribe
        const deletions = runs.changes.pipe(
          Stream.filter(isRunDeleted),
          Stream.map((deleted) => forget(current, deleted))
        )
        yield* Stream.merge(
          Stream.concat(
            Stream.make(sweep(current)),
            events.pipe(Stream.map(recordEach(current, recorded)))
          ),
          deletions
        ).pipe(
          Stream.runForEach((work) => work),
          Effect.forkScoped
        )
        yield* Effect.logInfo('Recording turn snapshots', { plugin: ctx.name })
      })
    )
    yield* ctx.serve(FollowRunChanges, ({ runId }) =>
      followRun(services, recorded, runId, NO_TURNS, (current) => changesOf(current, runId))
    )
    yield* ctx.serve(FollowWorkingTreeView, ({ runId, view }) =>
      followRun(services, recorded, runId, VIEW_UNAVAILABLE, (current) =>
        workingTreeOf(current, runId, view)
      )
    )
    yield* ctx.serve(GetFileDiff, ({ runId, comparison, path, previousPath }) =>
      Effect.flatMap(SubscriptionRef.get(services), (provided) =>
        fileDiff(provided, runId, comparison, path, previousPath)
      )
    )
    yield* Effect.logInfo('Run changes served', { plugin: ctx.name })
  })

export default setup
