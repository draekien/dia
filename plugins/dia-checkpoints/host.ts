import type { CommittedEvent, GitError, HostPluginContext, PluginSetup, Runs } from '@dia/plugin'
import { GitKey, RunEventsKey, RunsKey } from '@dia/plugin'
import { Effect, Option, PubSub, Stream, SubscriptionRef } from 'effect'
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

const recordEach =
  (services: Services, recorded: PubSub.PubSub<string>) => (committed: CommittedEvent) =>
    Option.match(boundaryOf(committed.event), {
      onNone: () => Effect.void,
      onSome: (boundary) => record(services, recorded, committed.runId, boundary)
    })

const NO_TURNS = RunTurns.make({ turns: [] })

const isNotARepository = (error: GitError) =>
  error.stderr.toLowerCase().includes('not a git repository')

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
    const changes: WorkingTreeChanges = yield* services.checkpoints.viewFiles(
      runId,
      cwd.value,
      view
    )
    return changes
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
  provided: Option.Option<Services>,
  recorded: PubSub.PubSub<string>,
  runId: string,
  whenMissing: A,
  read: (services: Services) => Effect.Effect<A>
) =>
  Option.match(provided, {
    onNone: () => Stream.make(whenMissing),
    onSome: (services) =>
      Stream.unwrap(
        Effect.map(PubSub.subscribe(recorded), (subscription) =>
          Stream.concat(
            Stream.make(runId),
            Stream.fromSubscription(subscription).pipe(Stream.filter((id) => id === runId))
          )
        )
      ).pipe(Stream.mapEffect(() => read(services)))
  })

const fileDiff = (
  provided: Option.Option<Services>,
  runId: string,
  comparison: Comparison,
  path: string
) =>
  Effect.gen(function* () {
    if (Option.isNone(provided)) return yield* new ChangesUnavailable({ runId })
    const { runs, checkpoints } = provided.value
    const cwd = yield* cwdOf(runs, runId)
    if (Option.isNone(cwd)) return yield* new ChangesUnavailable({ runId })
    return yield* checkpoints.fileDiff(runId, cwd.value, comparison, path)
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
        yield* events.pipe(Stream.runForEach(recordEach(current, recorded)), Effect.forkScoped)
        yield* Effect.logInfo('Recording turn snapshots', { plugin: ctx.name })
      })
    )
    yield* ctx.serve(FollowRunChanges, ({ runId }) =>
      SubscriptionRef.changes(services).pipe(
        Stream.switchMap((provided) =>
          followRun(provided, recorded, runId, NO_TURNS, (current) => changesOf(current, runId))
        )
      )
    )
    yield* ctx.serve(FollowWorkingTreeView, ({ runId, view }) =>
      SubscriptionRef.changes(services).pipe(
        Stream.switchMap((provided) =>
          followRun(provided, recorded, runId, VIEW_UNAVAILABLE, (current) =>
            workingTreeOf(current, runId, view)
          )
        )
      )
    )
    yield* ctx.serve(GetFileDiff, ({ runId, comparison, path }) =>
      Effect.flatMap(SubscriptionRef.get(services), (provided) =>
        fileDiff(provided, runId, comparison, path)
      )
    )
    yield* Effect.logInfo('Run changes served', { plugin: ctx.name })
  })

export default setup
