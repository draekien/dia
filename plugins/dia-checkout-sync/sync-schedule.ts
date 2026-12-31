import type { Git } from '@dia-plugin/dia-git/git'
import type { Project, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { Clock, Duration, Effect, Schedule, Stream, SubscriptionRef } from 'effect'
import type { SyncOutcome, SyncRecord, SyncSchedule } from './calls'
import type { SyncSettings } from './settings'
import { syncCheckout } from './sync-checkout'

const SYNC_CONCURRENCY = 4

/** The last sync of each project, by project id. */
export type SyncResults = SubscriptionRef.SubscriptionRef<ReadonlyMap<ProjectId, SyncRecord>>

/** What {@link runSyncSchedule} reads and writes. */
export interface SyncScheduleDeps {
  readonly git: Git
  /** The user projects now. */
  readonly projects: Effect.Effect<ReadonlyArray<Project>>
  /** Whether a busy run works in the directory with this `directoryKey`. */
  readonly isBusy: (directoryKey: string) => Effect.Effect<boolean>
  readonly settings: SyncSettings
  readonly results: SyncResults
}

const countOf = (outcomes: ReadonlyArray<SyncOutcome>, tags: ReadonlyArray<SyncOutcome['_tag']>) =>
  outcomes.filter((outcome) => tags.includes(outcome._tag)).length

const syncAll = ({ git, projects, isBusy, results }: SyncScheduleDeps) =>
  Effect.gen(function* () {
    const repositories = (yield* projects).filter((project) => project.isGitRepo)
    const current = new Set(repositories.map((project) => project.projectId))
    const stale = [...(yield* SubscriptionRef.get(results)).keys()].filter(
      (projectId) => !current.has(projectId)
    )
    if (stale.length > 0)
      yield* SubscriptionRef.update(results, (records) => {
        const kept = new Map(records)
        for (const projectId of stale) kept.delete(projectId)
        return kept
      })
    const record = (projectId: ProjectId, outcome: SyncOutcome) =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis
        yield* SubscriptionRef.update(results, (records) =>
          new Map(records).set(projectId, { at, outcome })
        )
        return outcome
      })
    const outcomes = yield* Effect.forEach(
      repositories,
      (project) =>
        Effect.uninterruptible(
          syncCheckout(git, project.directory, isBusy(project.directoryKey)).pipe(
            Effect.flatMap((outcome) => record(project.projectId, outcome)),
            Effect.annotateLogs({ projectId: project.projectId })
          )
        ),
      { concurrency: SYNC_CONCURRENCY }
    )
    yield* Effect.logInfo('Synced project checkouts', {
      synced: countOf(outcomes, ['UpToDate', 'FastForwarded']),
      skipped: countOf(outcomes, ['Skipped']),
      failed: countOf(outcomes, ['Failed']),
      noRemote: countOf(outcomes, ['NoRemote'])
    })
  })

const syncsFor = (deps: SyncScheduleDeps, schedule: SyncSchedule) =>
  schedule._tag === 'SyncOff'
    ? Stream.fromEffect(Effect.logInfo('Checkout sync is off'))
    : Stream.fromEffect(
        Effect.gen(function* () {
          yield* Effect.logInfo('Syncing project checkouts on a schedule', {
            minutes: schedule.minutes
          })
          yield* Effect.repeat(syncAll(deps), Schedule.spaced(Duration.minutes(schedule.minutes)))
        })
      )

/**
 * Syncs every user project that is a git repository on the saved schedule, writing each
 * project's last sync to `results`, until interrupted. It syncs at once and then once per
 * interval after the previous sync ends; saving a schedule starts a sync at once, and `SyncOff`
 * stops syncing. Each sync first drops the results of projects that are gone or no longer git
 * repositories. An interruption never separates a fast-forward from its result.
 */
export const runSyncSchedule = (deps: SyncScheduleDeps): Effect.Effect<void> =>
  deps.settings.changes.pipe(
    Stream.switchMap((settings) => syncsFor(deps, settings.schedule)),
    Stream.runDrain
  )
