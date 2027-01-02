import {
  Clock,
  Deferred,
  Duration,
  Effect,
  RcMap,
  Ref,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import {
  AdapterListing,
  Found,
  ISSUE_SNAPSHOT_LIMITS,
  type IssueAdapter,
  type IssueDetail,
  type IssueListing,
  type IssueLookup,
  type IssueRecord,
  IssueUnavailable
} from './issue'
import { type IssueAdapters, isIssueAdapter } from './registry'

interface Registration {
  readonly label: string
  readonly adapter: IssueAdapter
}

interface Held {
  readonly registration: Registration
  readonly at: number
  readonly listing: IssueListing
}

interface DirectoryFeed {
  readonly rows: SubscriptionRef.SubscriptionRef<ReadonlyArray<AdapterListing>>
  readonly relist: (force: boolean) => Effect.Effect<void>
}

const LISTING_HOLD_MS = 60_000
const UNAVAILABLE_HOLD_MS = 10_000
const FEED_IDLE = Duration.seconds(30)
const TICK = Duration.seconds(10)

const sameRows = Schema.toEquivalence(Schema.Array(AdapterListing))

const cut = (text: string, limit: number): string => {
  const kept = text.slice(0, limit)
  const last = kept.charCodeAt(kept.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? kept.slice(0, -1) : kept
}

const clip = (record: IssueRecord): IssueDetail => {
  const limits = ISSUE_SNAPSHOT_LIMITS
  const bodyCut = record.body.length > limits.bodyChars
  const droppedComments = record.comments.length > limits.comments
  const kept = record.comments.slice(-limits.comments)
  const commentCut = kept.some((comment) => comment.body.length > limits.commentChars)
  return {
    ...record,
    body: bodyCut ? cut(record.body, limits.bodyChars) : record.body,
    comments: kept.map((comment) =>
      comment.body.length > limits.commentChars
        ? { ...comment, body: cut(comment.body, limits.commentChars) }
        : comment
    ),
    truncated: bodyCut || droppedComments || commentCut
  }
}

const failed = (label: string) =>
  Effect.succeed(IssueUnavailable.make({ message: `${label} failed unexpectedly` }))

/**
 * Builds the {@link IssueAdapters} service. Each directory with a follower has one feed shared by
 * its followers: it reads every adapter once, keeps a `Listed` or `NotApplicable` answer for 60 s
 * and an `Unavailable` answer for 10 s, and is released 30 s after its last follower ends. Call it
 * once per host entry, in the plugin scope.
 */
export const makeIssueRegistry = Effect.fn('IssueRegistry.make')(function* () {
  const registrations = yield* SubscriptionRef.make<ReadonlyMap<string, Registration>>(new Map())

  const makeFeed = Effect.fn('IssueRegistry.makeFeed')(function* (directory: string) {
    const rows = yield* SubscriptionRef.make<ReadonlyArray<AdapterListing>>([])
    const held = yield* Ref.make<ReadonlyMap<string, Held>>(new Map())
    const lock = yield* Semaphore.make(1)

    const first = yield* Deferred.make<void>()

    const publish = Effect.gen(function* () {
      const current = yield* SubscriptionRef.get(registrations)
      const answers = yield* Ref.get(held)
      const next = [...current]
        .flatMap(([name, registration]): ReadonlyArray<AdapterListing> => {
          const answer = answers.get(name)
          return answer === undefined ||
            answer.registration !== registration ||
            answer.listing._tag === 'NotApplicable'
            ? []
            : [{ adapter: name, label: registration.label, listing: answer.listing }]
        })
        .sort((a, b) => a.label.localeCompare(b.label) || a.adapter.localeCompare(b.adapter))
      const before = yield* SubscriptionRef.get(rows)
      if (!sameRows(before, next)) yield* SubscriptionRef.set(rows, next)
      return next.length
    })

    const relist = (force: boolean) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* SubscriptionRef.get(registrations)
          const now = yield* Clock.currentTimeMillis
          yield* Effect.forEach(
            [...current],
            ([name, registration]) =>
              Effect.gen(function* () {
                const earlier = (yield* Ref.get(held)).get(name)
                const hold =
                  earlier?.listing._tag === 'Unavailable' ? UNAVAILABLE_HOLD_MS : LISTING_HOLD_MS
                if (!force && earlier?.registration === registration && now - earlier.at < hold) {
                  return
                }
                const listing = yield* registration.adapter
                  .list(directory)
                  .pipe(Effect.catchDefect(() => failed(registration.label)))
                yield* Ref.update(held, (answers) =>
                  new Map(answers).set(name, { registration, at: now, listing })
                )
                if ((yield* publish) > 0) yield* Deferred.succeed(first, undefined)
              }),
            { concurrency: 'unbounded', discard: true }
          )
          yield* publish
          yield* Deferred.succeed(first, undefined)
        })
      )

    yield* Effect.forkScoped(relist(true))
    yield* Deferred.await(first)
    yield* SubscriptionRef.changes(registrations).pipe(
      Stream.runForEach(() => relist(false)),
      Effect.forkScoped
    )
    yield* Effect.sleep(TICK).pipe(Effect.andThen(relist(false)), Effect.forever, Effect.forkScoped)
    return { rows, relist } satisfies DirectoryFeed
  })

  const feeds = yield* RcMap.make({
    lookup: (directory: string) => makeFeed(directory),
    idleTimeToLive: FEED_IDLE
  })

  const register: IssueAdapters['register'] = (ctx, adapter) =>
    Effect.gen(function* () {
      if (!isIssueAdapter(adapter)) {
        return yield* Effect.logError('An issue adapter was not registered; it is invalid', {
          adapter: ctx.name
        })
      }
      yield* Effect.acquireRelease(
        Effect.gen(function* () {
          const registration: Registration = { label: adapter.label, adapter }
          const replaced = yield* SubscriptionRef.modify(registrations, (current) => [
            current.get(ctx.name),
            new Map(current).set(ctx.name, registration)
          ])
          if (replaced !== undefined) {
            yield* Effect.logWarning(
              'An issue adapter registered again and replaced its earlier registration',
              { adapter: ctx.name }
            )
          }
          yield* Effect.logInfo('An issue adapter was registered', { adapter: ctx.name })
          return registration
        }),
        (registration) =>
          Effect.gen(function* () {
            yield* SubscriptionRef.update(registrations, (current) => {
              if (current.get(ctx.name) !== registration) return current
              const next = new Map(current)
              next.delete(ctx.name)
              return next
            })
            yield* Effect.logInfo('An issue adapter was unregistered', { adapter: ctx.name })
          })
      )
    })

  const follow: IssueAdapters['follow'] = (directory) =>
    Stream.unwrap(
      Effect.map(RcMap.get(feeds, directory), (feed) => SubscriptionRef.changes(feed.rows))
    )

  const refresh: IssueAdapters['refresh'] = (directory) =>
    Effect.gen(function* () {
      const live = yield* RcMap.has(feeds, directory)
      const feed = yield* RcMap.get(feeds, directory)
      if (live) yield* feed.relist(true)
    }).pipe(Effect.scoped)

  const get: IssueAdapters['get'] = (directory, adapter, id) =>
    Effect.gen(function* () {
      const registration = (yield* SubscriptionRef.get(registrations)).get(adapter)
      if (registration === undefined) {
        return IssueUnavailable.make({ message: `${adapter} is not loaded` })
      }
      const lookup = yield* registration.adapter
        .get(directory, id)
        .pipe(Effect.catchDefect(() => failed(registration.label)))
      return lookup._tag === 'AdapterFound' ? Found.make({ issue: clip(lookup.issue) }) : lookup
    }) satisfies Effect.Effect<IssueLookup>

  return { register, follow, refresh, get } satisfies IssueAdapters
})
