import { directoryKey, type HostPluginContext, type PluginSetup } from '@dia/plugin'
import { GitKey } from '@dia-plugin/dia-git/git'
import { type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import { type Project, type ProjectId, userProjects } from '@dia-plugin/dia-workspace/workspace'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Deferred, Effect, Option, Path, Stream, SubscriptionRef } from 'effect'
import {
  type CheckoutSyncSettings,
  CheckoutSyncStatus,
  FollowCheckoutSync,
  SaveCheckoutSyncSettings,
  type SyncRecord
} from './calls'
import { makeSyncSettings } from './settings'
import { runSyncSchedule } from './sync-schedule'

const statusOf = ([settings, records, projects]: readonly [
  CheckoutSyncSettings,
  ReadonlyMap<ProjectId, SyncRecord>,
  ReadonlyArray<Project>
]) =>
  CheckoutSyncStatus.make({
    schedule: settings.schedule,
    projects: projects.flatMap((project) => {
      const record = records.get(project.projectId)
      return record === undefined
        ? []
        : [{ projectId: project.projectId, name: project.displayName, ...record }]
    })
  })

const sameProjects = (left: ReadonlyArray<Project>, right: ReadonlyArray<Project>) =>
  left.length === right.length &&
  left.every(
    (project, index) =>
      project.projectId === right[index]?.projectId &&
      project.displayName === right[index].displayName &&
      project.isGitRepo === right[index].isGitRepo
  )

const busyIn = (runs: Runs, path: Path.Path) => (key: string) =>
  Effect.gen(function* () {
    const busy = Option.getOrElse(yield* Stream.runHead(runs.busy), (): ReadonlyArray<string> => [])
    if (busy.length === 0) return false
    for (const info of yield* runs.list) {
      if (busy.includes(info.runId) && (yield* directoryKey(info.cwd)) === key) return true
    }
    return false
  }).pipe(Effect.provideService(Path.Path, path))

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const settings = yield* makeSyncSettings(ctx.dataDir)
    const results = yield* SubscriptionRef.make<ReadonlyMap<ProjectId, SyncRecord>>(new Map())
    const projects = yield* SubscriptionRef.make<ReadonlyArray<Project>>([])
    const projectsLoaded = yield* Deferred.make<void>()
    yield* ctx.whenProvided([WorkspaceKey], ({ workspace }) =>
      workspace.changes.pipe(
        Stream.map((next) => userProjects(next).map((entry) => entry.project)),
        Stream.changesWith(sameProjects),
        Stream.runForEach((next) =>
          SubscriptionRef.set(projects, next).pipe(
            Effect.andThen(Deferred.succeed(projectsLoaded, undefined))
          )
        ),
        Effect.forkScoped
      )
    )

    yield* ctx.serve(FollowCheckoutSync, () =>
      Stream.zipLatestAll(
        settings.changes,
        SubscriptionRef.changes(results),
        SubscriptionRef.changes(projects)
      ).pipe(Stream.map(statusOf))
    )
    yield* ctx.serve(SaveCheckoutSyncSettings, ({ settings: next }) => settings.save(next))

    yield* ctx.whenProvided([GitKey, RunsKey], ({ git, runs }) =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          SubscriptionRef.set(results, new Map()).pipe(
            Effect.andThen(Effect.logInfo('Stopped syncing project checkouts'))
          )
        )
        yield* Deferred.await(projectsLoaded).pipe(
          Effect.andThen(
            runSyncSchedule({
              git,
              projects: SubscriptionRef.get(projects),
              isBusy: busyIn(runs, path),
              settings,
              results
            })
          ),
          Effect.forkScoped
        )
        yield* Effect.logInfo('Syncing project checkouts', { plugin: ctx.name })
      })
    )
    yield* Effect.logInfo('Checkout sync served', { plugin: ctx.name })
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
