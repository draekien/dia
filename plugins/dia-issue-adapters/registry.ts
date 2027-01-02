import { ServiceKey } from '@dia/plugin'
import { type Effect, Predicate, type Scope, type Stream } from 'effect'
import type { AdapterListing, IssueAdapter, IssueLookup } from './issue'

/**
 * The issue adapters loaded in dia. Read it with `ctx.whenProvided([IssueAdaptersKey], …)`, so a
 * reload of `dia-issue-adapters` does not close the reader.
 */
export interface IssueAdapters {
  /**
   * Registers the calling plugin (`ctx.name`) as an issue adapter until the calling scope closes.
   * A registration under a name already registered replaces it and logs a warning (a reload
   * overlaps); closing the replaced registration's scope afterwards leaves the new one. An
   * adapter whose `list` or `get` is not a function registers nothing and logs an error naming
   * `ctx.name`.
   */
  readonly register: (
    ctx: { readonly name: string },
    adapter: IssueAdapter
  ) => Effect.Effect<void, never, Scope.Scope>
  /**
   * The listings of every adapter that serves `directory`, ordered by `label`, then `adapter`:
   * the current list, then every change. Adapters answering `NotApplicable` are omitted.
   * Concurrent followers of one directory share one read.
   */
  readonly follow: (directory: string) => Stream.Stream<ReadonlyArray<AdapterListing>>
  /** Reads every adapter's listing of `directory` again now. */
  readonly refresh: (directory: string) => Effect.Effect<void>
  /**
   * The issue `id` of `adapter`, clipped to `ISSUE_SNAPSHOT_LIMITS` with `truncated` set.
   * `Unavailable` with `<adapter> is not loaded` while `adapter` is not registered.
   */
  readonly get: (directory: string, adapter: string, id: string) => Effect.Effect<IssueLookup>
}

/** Whether `value` has the shape of {@link IssueAdapters}: `register`, `refresh` and `get` are functions, and `follow` is a function. */
export const isIssueAdapters = (value: unknown): value is IssueAdapters =>
  Predicate.hasProperty(value, 'register') &&
  Predicate.isFunction(value.register) &&
  Predicate.hasProperty(value, 'follow') &&
  Predicate.isFunction(value.follow) &&
  Predicate.hasProperty(value, 'refresh') &&
  Predicate.isFunction(value.refresh) &&
  Predicate.hasProperty(value, 'get') &&
  Predicate.isFunction(value.get)

/** The key `dia-issue-adapters` provides {@link IssueAdapters} under. Read it with `ctx.whenProvided`. */
export const IssueAdaptersKey = ServiceKey.make('issueAdapters', isIssueAdapters)

/** Whether `value` is an {@link IssueAdapter}: a `label` string with `list` and `get` functions. */
export const isIssueAdapter = (value: unknown): value is IssueAdapter =>
  Predicate.hasProperty(value, 'label') &&
  Predicate.isString(value.label) &&
  Predicate.hasProperty(value, 'list') &&
  Predicate.isFunction(value.list) &&
  Predicate.hasProperty(value, 'get') &&
  Predicate.isFunction(value.get)
