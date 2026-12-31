import { type Git, GitError } from '@dia-plugin/dia-git/git'
import { type Project, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { Deferred, Duration, Effect, Fiber, Ref, SubscriptionRef } from 'effect'
import { TestClock } from 'effect/testing'
import {
  type CheckoutSyncSettings,
  FastForwarded,
  SyncEvery,
  SyncOff,
  type SyncRecord,
  UpToDate
} from './calls'
import type { SyncSettings } from './settings'
import { runSyncSchedule } from './sync-schedule'

const project = (n: number, isGitRepo = true): Project => ({
  projectId: ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`),
  directory: `/repo/${n}`,
  directoryKey: `/repo/${n}`,
  displayName: `repo ${n}`,
  isGitRepo
})

const ONE = project(1)
const TWO = project(2)

const every = (minutes: SyncEvery['minutes']): CheckoutSyncSettings => ({
  schedule: SyncEvery.make({ minutes })
})
const OFF: CheckoutSyncSettings = { schedule: SyncOff.make({}) }

interface Checkout {
  readonly fetch?: Effect.Effect<void, GitError>
  readonly behind?: number
  readonly fastForward?: Effect.Effect<void>
}

/** A `Git` for checkouts on `main`, clean, with `origin/HEAD` set; per directory it fetches, is `behind` commits behind, and fast-forwards as `checkouts` says. Counts fetches per directory. */
const fakeGit = (checkouts: Record<string, Checkout>, fetches: Ref.Ref<ReadonlyArray<string>>) => {
  const of = (directory: string): Checkout => checkouts[directory] ?? {}
  return {
    remoteUrl: () => Effect.succeedSome('https://example.com/repo.git'),
    fetch: (directory: string) =>
      Ref.update(fetches, (seen) => [...seen, directory]).pipe(
        Effect.andThen(of(directory).fetch ?? Effect.void)
      ),
    createMissingRemoteHead: () => Effect.void,
    remoteHead: () => Effect.succeedSome('origin/main'),
    resolveCommit: () => Effect.succeedSome('abc'),
    currentBranch: () => Effect.succeedSome('main'),
    status: () => Effect.succeed([]),
    log: (directory: string, options: ReadonlyArray<string>) =>
      Effect.succeed(
        options.includes('HEAD..origin/main') ? 'c\n'.repeat(of(directory).behind ?? 0) : ''
      ),
    fastForward: (directory: string) => of(directory).fastForward ?? Effect.void
  } as unknown as Git
}

const fakeSettings = (
  ref: SubscriptionRef.SubscriptionRef<CheckoutSyncSettings>
): SyncSettings => ({
  get: SubscriptionRef.get(ref),
  changes: SubscriptionRef.changes(ref),
  save: (settings) => SubscriptionRef.set(ref, settings)
})

const start = (options: {
  readonly settings: CheckoutSyncSettings
  readonly projects: ReadonlyArray<Project>
  readonly checkouts?: Record<string, Checkout>
}) =>
  Effect.gen(function* () {
    const fetches = yield* Ref.make<ReadonlyArray<string>>([])
    const settingsRef = yield* SubscriptionRef.make(options.settings)
    const projectsRef = yield* Ref.make(options.projects)
    const results = yield* SubscriptionRef.make<ReadonlyMap<ProjectId, SyncRecord>>(new Map())
    const fiber = yield* runSyncSchedule({
      git: fakeGit(options.checkouts ?? {}, fetches),
      projects: Ref.get(projectsRef),
      isBusy: () => Effect.succeed(false),
      settings: fakeSettings(settingsRef),
      results
    }).pipe(Effect.forkChild)
    yield* settle
    return {
      fiber,
      results,
      settingsRef,
      projectsRef,
      syncCount: Effect.map(
        Ref.get(fetches),
        (seen) => seen.filter((d) => d === ONE.directory).length
      )
    }
  })

/** Lets the forked schedule run every step it can without the clock moving; the fakes never wait on anything else. */
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true })

/** Moves the clock by `duration`, then lets the schedule catch up. */
const advance = (duration: Duration.Input) =>
  TestClock.adjust(duration).pipe(Effect.andThen(settle))

const outcomeOf = (results: ReadonlyMap<ProjectId, SyncRecord>, p: Project) =>
  results.get(p.projectId)?.outcome

describe('runSyncSchedule', () => {
  it.effect('syncs at once, then once each interval and not before it', () =>
    Effect.gen(function* () {
      const { syncCount } = yield* start({ settings: every(5), projects: [ONE] })
      assert.strictEqual(yield* syncCount, 1)

      yield* advance(Duration.minutes(4))
      assert.strictEqual(yield* syncCount, 1)

      yield* advance(Duration.minutes(1))
      assert.strictEqual(yield* syncCount, 2)
    })
  )

  it.effect('runs no sync while the schedule is off', () =>
    Effect.gen(function* () {
      const { syncCount } = yield* start({ settings: OFF, projects: [ONE] })

      yield* advance(Duration.hours(1))

      assert.strictEqual(yield* syncCount, 0)
    })
  )

  it.effect('starts a sync at once when a schedule is saved, and follows its interval', () =>
    Effect.gen(function* () {
      const { syncCount, settingsRef } = yield* start({ settings: OFF, projects: [ONE] })

      yield* SubscriptionRef.set(settingsRef, every(30))
      yield* advance(Duration.zero)
      assert.strictEqual(yield* syncCount, 1)

      yield* advance(Duration.minutes(15))
      assert.strictEqual(yield* syncCount, 1)

      yield* advance(Duration.minutes(15))
      assert.strictEqual(yield* syncCount, 2)
    })
  )

  it.effect('records a failed project and still syncs the others', () =>
    Effect.gen(function* () {
      const offline = new GitError({
        cwd: ONE.directory,
        args: ['fetch'],
        exitCode: 128,
        stderr: ''
      })
      const { results } = yield* start({
        settings: every(5),
        projects: [ONE, TWO],
        checkouts: { [ONE.directory]: { fetch: Effect.fail(offline) } }
      })

      const records = yield* SubscriptionRef.get(results)
      assert.strictEqual(outcomeOf(records, ONE)?._tag, 'Failed')
      assert.deepStrictEqual(outcomeOf(records, TWO), UpToDate.make({}))
    })
  )

  it.effect('records when each sync ended, from the clock', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Duration.toMillis(Duration.hours(1)))
      const { results } = yield* start({ settings: every(5), projects: [ONE] })

      const records = yield* SubscriptionRef.get(results)
      assert.strictEqual(records.get(ONE.projectId)?.at, Duration.toMillis(Duration.hours(1)))
    })
  )

  it.effect('gives a project that is not a git repository no result', () =>
    Effect.gen(function* () {
      const plain = project(3, false)
      const { results, syncCount } = yield* start({ settings: every(5), projects: [ONE, plain] })

      const records = yield* SubscriptionRef.get(results)
      assert.isFalse(records.has(plain.projectId))
      assert.strictEqual(yield* syncCount, 1)
    })
  )

  it.effect('drops the result of a project that left the workspace at the next sync', () =>
    Effect.gen(function* () {
      const { results, projectsRef } = yield* start({ settings: every(5), projects: [ONE, TWO] })

      yield* Ref.set(projectsRef, [ONE])
      yield* advance(Duration.minutes(5))

      const records = yield* SubscriptionRef.get(results)
      assert.deepStrictEqual([...records.keys()], [ONE.projectId])
    })
  )

  it.effect('drops the result of a project that stopped being a git repository', () =>
    Effect.gen(function* () {
      const { results, projectsRef } = yield* start({ settings: every(5), projects: [ONE] })

      yield* Ref.set(projectsRef, [project(1, false)])
      yield* advance(Duration.minutes(5))

      assert.strictEqual((yield* SubscriptionRef.get(results)).size, 0)
    })
  )

  it.effect('lets a running fast-forward finish and records it when the schedule changes', () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const { results, settingsRef } = yield* start({
        settings: every(5),
        projects: [ONE],
        checkouts: { [ONE.directory]: { behind: 3, fastForward: Deferred.await(release) } }
      })

      yield* SubscriptionRef.set(settingsRef, OFF)
      yield* advance(Duration.zero)
      yield* Deferred.succeed(release, undefined)
      yield* advance(Duration.zero)

      const records = yield* SubscriptionRef.get(results)
      assert.deepStrictEqual(outcomeOf(records, ONE), FastForwarded.make({ commits: 3 }))
    })
  )

  it.effect('stops syncing when interrupted', () =>
    Effect.gen(function* () {
      const { fiber, syncCount } = yield* start({ settings: every(5), projects: [ONE] })

      yield* Fiber.interrupt(fiber)
      yield* advance(Duration.minutes(30))

      assert.strictEqual(yield* syncCount, 1)
    })
  )
})
