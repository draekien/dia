import { assert, describe, it } from '@effect/vitest'
import { Effect, Fiber, Ref, Scope, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import {
  AdapterFound,
  type AdapterIssueLookup,
  type AdapterListing,
  ISSUE_SNAPSHOT_LIMITS,
  type IssueAdapter,
  type IssueListing,
  type IssueRecord,
  type IssueSummary,
  IssueUnavailable,
  Listed,
  NotApplicable
} from './issue'
import { makeIssueRegistry } from './issue-registry'
import { isIssueAdapters } from './registry'

const summary = (key: string): IssueSummary => ({
  id: key.slice(1),
  key,
  title: `Issue ${key}`,
  labels: [],
  createdAt: 1
})

const record = (overrides: Partial<IssueRecord> = {}): IssueRecord => ({
  ...summary('#1'),
  url: 'https://example.test/1',
  author: 'ada',
  body: 'body',
  comments: [],
  ...overrides
})

const adapterOf = (
  label: string,
  answers: () => IssueListing,
  lookup: () => AdapterIssueLookup = () => AdapterFound.make({ issue: record() })
) => {
  const lists = { count: 0, directories: [] as string[] }
  const adapter: IssueAdapter = {
    label,
    list: (directory) =>
      Effect.sync(() => {
        lists.count++
        lists.directories.push(directory)
        return answers()
      }),
    get: () => Effect.sync(lookup)
  }
  return { adapter, lists }
}

const listed =
  (...keys: string[]) =>
  () =>
    Listed.make({ issues: keys.map(summary) })

const collecting = (stream: Stream.Stream<ReadonlyArray<AdapterListing>>) =>
  Effect.gen(function* () {
    const seen = yield* Ref.make<ReadonlyArray<ReadonlyArray<AdapterListing>>>([])
    yield* stream.pipe(
      Stream.runForEach((rows) => Ref.update(seen, (all) => [...all, rows])),
      Effect.forkScoped
    )
    yield* Effect.yieldNow
    return seen
  })

const keysOf = (rows: ReadonlyArray<AdapterListing>) =>
  rows.map(({ adapter, listing }) => [
    adapter,
    listing._tag === 'Listed' ? listing.issues.map((issue) => issue.key) : listing._tag
  ])

describe('issue registry', () => {
  it.effect('lists an adapter under the name of the registering plugin', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const { adapter } = adapterOf('GitHub', listed('#412', '#7'))
      yield* registry.register({ name: 'dia-github-issues' }, adapter)

      const first = yield* registry.follow('/repo').pipe(Stream.take(1), Stream.runCollect)

      assert.deepStrictEqual(
        first.map((rows) => rows.map(({ adapter: id, label }) => [id, label])),
        [[['dia-github-issues', 'GitHub']]]
      )
      assert.deepStrictEqual(keysOf(first[0] ?? []), [['dia-github-issues', ['#412', '#7']]])
    }).pipe(Effect.scoped)
  )

  it.effect('omits an adapter that does not serve the directory', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register(
        { name: 'b-adapter' },
        adapterOf('B', () => NotApplicable.make({})).adapter
      )
      yield* registry.register({ name: 'a-adapter' }, adapterOf('A', listed('#1')).adapter)

      const [rows] = yield* registry.follow('/repo').pipe(Stream.take(1), Stream.runCollect)

      assert.deepStrictEqual(keysOf(rows ?? []), [['a-adapter', ['#1']]])
    }).pipe(Effect.scoped)
  )

  it.effect('orders listings by label, then adapter name', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register({ name: 'z-plugin' }, adapterOf('Same', listed('#1')).adapter)
      yield* registry.register({ name: 'a-plugin' }, adapterOf('Same', listed('#2')).adapter)
      yield* registry.register({ name: 'm-plugin' }, adapterOf('Alpha', listed('#3')).adapter)

      const seen = yield* collecting(registry.follow('/repo'))
      yield* TestClock.adjust('1 second')

      assert.deepStrictEqual(
        ((yield* Ref.get(seen)).at(-1) ?? []).map((row) => row.adapter),
        ['m-plugin', 'a-plugin', 'z-plugin']
      )
    }).pipe(Effect.scoped)
  )

  it.effect('reads an adapter once for two concurrent followers of one directory', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const { adapter, lists } = adapterOf('GitHub', listed('#1'))
      yield* registry.register({ name: 'dia-github-issues' }, adapter)

      const one = yield* registry
        .follow('/repo')
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
      const two = yield* registry
        .follow('/repo')
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
      yield* Fiber.join(one)
      yield* Fiber.join(two)

      assert.strictEqual(lists.count, 1)
    }).pipe(Effect.scoped)
  )

  it.effect('reads each directory separately', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const { adapter, lists } = adapterOf('GitHub', listed('#1'))
      yield* registry.register({ name: 'dia-github-issues' }, adapter)

      yield* registry.follow('/one').pipe(Stream.take(1), Stream.runDrain)
      yield* registry.follow('/two').pipe(Stream.take(1), Stream.runDrain)

      assert.deepStrictEqual(lists.directories.sort(), ['/one', '/two'])
    }).pipe(Effect.scoped)
  )

  it.effect('holds a Listed answer for 60 seconds', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const { adapter, lists } = adapterOf('GitHub', listed('#1'))
      yield* registry.register({ name: 'dia-github-issues' }, adapter)
      yield* collecting(registry.follow('/repo'))

      yield* TestClock.adjust('59 seconds')
      assert.strictEqual(lists.count, 1)

      yield* TestClock.adjust('1 second')
      assert.strictEqual(lists.count, 2)
    }).pipe(Effect.scoped)
  )

  it.effect('holds an Unavailable answer for 10 seconds, then reads again', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      let answer: IssueListing = IssueUnavailable.make({ message: 'GitHub CLI not found' })
      const { adapter, lists } = adapterOf('GitHub', () => answer)
      yield* registry.register({ name: 'dia-github-issues' }, adapter)
      const seen = yield* collecting(registry.follow('/repo'))

      yield* TestClock.adjust('9 seconds')
      assert.strictEqual(lists.count, 1)

      answer = Listed.make({ issues: [summary('#1')] })
      yield* TestClock.adjust('1 second')

      assert.strictEqual(lists.count, 2)
      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf), [
        [['dia-github-issues', 'Unavailable']],
        [['dia-github-issues', ['#1']]]
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('refresh reads every adapter again before the hold ends', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      let answer = listed('#1')
      const { adapter, lists } = adapterOf('GitHub', () => answer())
      yield* registry.register({ name: 'dia-github-issues' }, adapter)
      const seen = yield* collecting(registry.follow('/repo'))

      answer = listed('#1', '#2')
      yield* registry.refresh('/repo')

      assert.strictEqual(lists.count, 2)
      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf).at(-1), [
        ['dia-github-issues', ['#1', '#2']]
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('adds an adapter registered while a follower is listening', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register({ name: 'a-plugin' }, adapterOf('A', listed('#1')).adapter)
      const seen = yield* collecting(registry.follow('/repo'))

      yield* registry.register({ name: 'b-plugin' }, adapterOf('B', listed('#2')).adapter)
      yield* Effect.yieldNow

      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf).at(-1), [
        ['a-plugin', ['#1']],
        ['b-plugin', ['#2']]
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('removes an adapter when its registering scope closes', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register({ name: 'a-plugin' }, adapterOf('A', listed('#1')).adapter)
      const scope = yield* Scope.make()
      yield* registry
        .register({ name: 'b-plugin' }, adapterOf('B', listed('#2')).adapter)
        .pipe(Scope.provide(scope))
      const seen = yield* collecting(registry.follow('/repo'))

      yield* Scope.close(scope, yield* Effect.exit(Effect.void))
      yield* Effect.yieldNow

      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf).at(-1), [['a-plugin', ['#1']]])
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the newer registration when the replaced one closes afterwards', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const older = yield* Scope.make()
      yield* registry
        .register({ name: 'dia-github-issues' }, adapterOf('Old', listed('#1')).adapter)
        .pipe(Scope.provide(older))
      yield* registry.register(
        { name: 'dia-github-issues' },
        adapterOf('New', listed('#2')).adapter
      )

      yield* Scope.close(older, yield* Effect.exit(Effect.void))
      const [rows] = yield* registry.follow('/repo').pipe(Stream.take(1), Stream.runCollect)

      assert.deepStrictEqual(
        (rows ?? []).map(({ adapter, label }) => [adapter, label]),
        [['dia-github-issues', 'New']]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('registers nothing for an adapter without list and get functions', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const broken: unknown = { label: 'Broken' }

      yield* registry.register({ name: 'broken' }, broken as IssueAdapter)
      const [rows] = yield* registry.follow('/repo').pipe(Stream.take(1), Stream.runCollect)

      assert.deepStrictEqual(rows, [])
    }).pipe(Effect.scoped)
  )

  it.effect('answers Unavailable for an adapter whose list throws', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const throwing: IssueAdapter = {
        label: 'Throwing',
        list: () => Effect.die(new Error('boom')),
        get: () => Effect.die(new Error('boom'))
      }
      yield* registry.register({ name: 'throwing' }, throwing)

      const [rows] = yield* registry.follow('/repo').pipe(Stream.take(1), Stream.runCollect)

      assert.deepStrictEqual(
        (rows ?? []).map(({ listing }) => listing),
        [IssueUnavailable.make({ message: 'Throwing failed unexpectedly' })]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('isIssueAdapters accepts the registry and rejects a partial service', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()

      assert.isTrue(isIssueAdapters(registry))
      assert.isFalse(isIssueAdapters({ register: registry.register, follow: registry.follow }))
    }).pipe(Effect.scoped)
  )
})

describe('issue registry with a slow adapter', () => {
  it.effect('emits a fast adapter row before a slow adapter answers', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register({ name: 'fast' }, adapterOf('Fast', listed('#1')).adapter)
      const slow: IssueAdapter = {
        label: 'Slow',
        list: () => Effect.sleep('30 seconds').pipe(Effect.as(Listed.make({ issues: [] }))),
        get: () => Effect.never
      }
      yield* registry.register({ name: 'slow' }, slow)
      const seen = yield* collecting(registry.follow('/repo'))

      yield* TestClock.adjust('1 second')

      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf), [[['fast', ['#1']]]])

      yield* TestClock.adjust('30 seconds')

      assert.deepStrictEqual((yield* Ref.get(seen)).map(keysOf).at(-1), [
        ['fast', ['#1']],
        ['slow', []]
      ])
    }).pipe(Effect.scoped)
  )
})

describe('issue registry get', () => {
  const lookup = (issue: IssueRecord) => () => AdapterFound.make({ issue })

  const served = (issue: IssueRecord) =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      yield* registry.register(
        { name: 'dia-github-issues' },
        adapterOf('GitHub', listed(), lookup(issue)).adapter
      )
      return yield* registry.get('/repo', 'dia-github-issues', '1')
    })

  it.effect('returns a small issue unchanged and not truncated', () =>
    Effect.gen(function* () {
      const issue = record({ comments: [{ author: 'bob', body: 'hi', at: 2 }] })

      const result = yield* served(issue)

      assert.deepStrictEqual(result, { _tag: 'Found', issue: { ...issue, truncated: false } })
    }).pipe(Effect.scoped)
  )

  it.effect('cuts a body over the limit and marks the issue truncated', () =>
    Effect.gen(function* () {
      const body = 'x'.repeat(ISSUE_SNAPSHOT_LIMITS.bodyChars + 1)

      const result = yield* served(record({ body }))

      assert.isTrue(result._tag === 'Found' && result.issue.truncated)
      assert.strictEqual(result._tag === 'Found' ? result.issue.body.length : -1, 20_000)
    }).pipe(Effect.scoped)
  )

  it.effect('does not end a cut body on half of an emoji', () =>
    Effect.gen(function* () {
      const body = `${'x'.repeat(ISSUE_SNAPSHOT_LIMITS.bodyChars - 1)}😀tail`

      const result = yield* served(record({ body }))

      assert.strictEqual(
        result._tag === 'Found' ? result.issue.body : '',
        'x'.repeat(ISSUE_SNAPSHOT_LIMITS.bodyChars - 1)
      )
    }).pipe(Effect.scoped)
  )

  it.effect('keeps a body exactly at the limit whole', () =>
    Effect.gen(function* () {
      const body = 'x'.repeat(ISSUE_SNAPSHOT_LIMITS.bodyChars)

      const result = yield* served(record({ body }))

      assert.isTrue(result._tag === 'Found' && !result.issue.truncated)
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the last 20 comments when there are more', () =>
    Effect.gen(function* () {
      const comments = Array.from({ length: 25 }, (_, index) => ({
        author: 'bob',
        body: `c${index + 1}`,
        at: index
      }))

      const result = yield* served(record({ comments }))

      assert.isTrue(result._tag === 'Found' && result.issue.truncated)
      assert.deepStrictEqual(
        result._tag === 'Found' ? result.issue.comments.map((c) => c.body) : [],
        Array.from({ length: 20 }, (_, index) => `c${index + 6}`)
      )
    }).pipe(Effect.scoped)
  )

  it.effect('cuts a comment over the limit and marks the issue truncated', () =>
    Effect.gen(function* () {
      const long = 'y'.repeat(ISSUE_SNAPSHOT_LIMITS.commentChars + 1)

      const result = yield* served(record({ comments: [{ author: 'bob', body: long, at: 1 }] }))

      assert.isTrue(result._tag === 'Found' && result.issue.truncated)
      assert.strictEqual(
        result._tag === 'Found' ? result.issue.comments[0]?.body.length : -1,
        2_000
      )
    }).pipe(Effect.scoped)
  )

  it.effect('answers an adapter that is not registered as not loaded', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()

      const result = yield* registry.get('/repo', 'linear', '1')

      assert.deepStrictEqual(result, { _tag: 'Unavailable', message: 'linear is not loaded' })
    }).pipe(Effect.scoped)
  )

  it.effect('passes an adapter Unavailable through', () =>
    Effect.gen(function* () {
      const registry = yield* makeIssueRegistry()
      const down = IssueUnavailable.make({ message: 'Not signed in to GitHub. Run gh auth login' })
      yield* registry.register(
        { name: 'dia-github-issues' },
        adapterOf('GitHub', listed(), () => down).adapter
      )

      const result = yield* registry.get('/repo', 'dia-github-issues', '1')

      assert.deepStrictEqual(result, down)
    }).pipe(Effect.scoped)
  )
})
