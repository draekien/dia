import type { PermissionMode } from '@dia-plugin/dia-agent-adapters/session'
import {
  type RunChange,
  type RunEndingError,
  type RunInfo,
  type RunSpec,
  type Runs,
  RunsNotLoadedError
} from '@dia-plugin/dia-runs/runs'
import type {
  WorktreeCreateError,
  WorktreeReattachError
} from '@dia-plugin/dia-worktrees/worktrees'
import { Context, Effect, Layer, Option, Queue, Stream, SubscriptionRef } from 'effect'
import type { PaneConfig } from './workspace'

const NOT_LOADED = 'The dia-runs plugin is not loaded'

/** Every run a provider holds, read right after its changes were subscribed to. */
export interface RunsListed {
  readonly _tag: 'RunsListed'
  readonly runs: ReadonlyArray<RunInfo>
}

/** The run service while `dia-runs` provides one. Fill it from the plugin's host entry. */
export class ProvidedRuns extends Context.Service<
  ProvidedRuns,
  SubscriptionRef.SubscriptionRef<Option.Option<Runs>>
>()('dia-workspace/ProvidedRuns') {}

/**
 * The part of {@link Runs} the tabs use, delegating to the run service `dia-runs` provides at the
 * time of each call. `changes` follows the provider across reloads: each time it subscribes to a
 * provider it emits the runs that provider lists, then each of its changes. With no provider, `open` fails with {@link RunsNotLoadedError}, `isLive` is false,
 * `discoverSessions` is empty, `setPermissionMode` keeps the mode and sets it on the next provider
 * before its runs are listed, and every other member logs and does nothing. Provide it with
 * {@link RunsClientLive}.
 */
export class RunsClient extends Context.Service<
  RunsClient,
  Pick<
    Runs,
    | 'close'
    | 'retire'
    | 'isLive'
    | 'end'
    | 'markDirectoryCreated'
    | 'setThinkingLevel'
    | 'setPermissionMode'
    | 'setModel'
    | 'send'
    | 'discoverSessions'
  > & {
    readonly changes: Stream.Stream<RunChange | RunsListed>
    readonly open: (
      spec: RunSpec
    ) => Effect.Effect<
      PaneConfig,
      WorktreeCreateError | WorktreeReattachError | RunEndingError | RunsNotLoadedError
    >
  }
>()('RunsClient') {}

/** The live {@link RunsClient}. Requires {@link ProvidedRuns}. */
export const RunsClientLive = Layer.effect(
  RunsClient,
  Effect.gen(function* () {
    const provided = yield* ProvidedRuns
    const current = SubscriptionRef.get(provided)

    const withRuns = <A>(name: string, fallback: A, run: (runs: Runs) => Effect.Effect<A>) =>
      Effect.flatMap(
        current,
        Option.match({
          onSome: run,
          onNone: () =>
            Effect.logWarning(`${NOT_LOADED}; ${name} did nothing`).pipe(Effect.as(fallback))
        })
      )

    const unsentModes = new Map<string, PermissionMode>()

    const keepMode = (runId: string, mode: PermissionMode) =>
      Effect.sync(() => unsentModes.set(runId, mode)).pipe(
        Effect.andThen(Effect.logInfo(`${NOT_LOADED}; kept a permission mode`, { runId, mode }))
      )

    const sendMode = (runs: Runs, runId: string, mode: PermissionMode) =>
      Effect.sync(() => unsentModes.delete(runId)).pipe(
        Effect.andThen(runs.setPermissionMode(runId, mode))
      )

    const following = (runs: Runs) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* Effect.forEach([...unsentModes], ([runId, mode]) => sendMode(runs, runId, mode), {
            discard: true
          })
          const queue = yield* Queue.unbounded<RunChange>()
          yield* runs.changes.pipe(
            Stream.runForEach((change) => Queue.offer(queue, change)),
            Effect.forkScoped({ startImmediately: true })
          )
          const listed: RunsListed = { _tag: 'RunsListed', runs: yield* runs.list }
          return Stream.concat(Stream.make(listed), Stream.fromQueue(queue))
        })
      )

    const changes = SubscriptionRef.changes(provided).pipe(
      Stream.tap((runs) =>
        Effect.logInfo('Following the run service provider', { loaded: Option.isSome(runs) })
      ),
      Stream.switchMap(Option.match({ onNone: () => Stream.empty, onSome: following }))
    )

    return RunsClient.of({
      open: (spec) =>
        Effect.gen(function* () {
          const runs = yield* current
          if (Option.isNone(runs)) return yield* new RunsNotLoadedError({ runId: spec.runId })
          return yield* runs.value.open(spec)
        }),
      close: (runId) => withRuns('close', undefined, (runs) => runs.close(runId)),
      retire: (runId, as) => withRuns('retire', undefined, (runs) => runs.retire(runId, as)),
      isLive: (runId) => withRuns('isLive', false, (runs) => runs.isLive(runId)),
      end: (runId) =>
        Effect.flatMap(
          current,
          Option.match({
            onSome: (runs) => runs.end(runId),
            onNone: () => Effect.logWarning(`${NOT_LOADED}; end did nothing`)
          })
        ),
      markDirectoryCreated: (runId) =>
        withRuns('markDirectoryCreated', undefined, (runs) => runs.markDirectoryCreated(runId)),
      setThinkingLevel: (runId, level) =>
        withRuns('setThinkingLevel', undefined, (runs) => runs.setThinkingLevel(runId, level)),
      setPermissionMode: (runId, mode) =>
        Effect.flatMap(
          current,
          Option.match({
            onSome: (runs) => sendMode(runs, runId, mode),
            onNone: () => keepMode(runId, mode)
          })
        ),
      setModel: (runId, model) =>
        withRuns('setModel', undefined, (runs) => runs.setModel(runId, model)),
      send: (runId, text, mode, attachments) =>
        withRuns('send', undefined, (runs) => runs.send(runId, text, mode, attachments)),
      changes,
      discoverSessions: (directory) =>
        withRuns('discoverSessions', [], (runs) => runs.discoverSessions(directory))
    })
  })
)
