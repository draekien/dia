import { IssueComment } from '@dia-plugin/dia-agent-adapters/session'
import type { Effect } from 'effect'
import { Schema } from 'effect'

/** One row of an issue list. `id` is opaque outside the adapter; `key` is what the user reads (`#412`); `createdAt` is epoch milliseconds. */
export const IssueSummary = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  title: Schema.String,
  labels: Schema.Array(Schema.String),
  createdAt: Schema.Finite
})
/** One issue list row; see {@link IssueSummary}. */
export type IssueSummary = typeof IssueSummary.Type

/** An issue as an adapter reads it, in full. */
export const IssueRecord = Schema.Struct({
  ...IssueSummary.fields,
  url: Schema.String,
  author: Schema.String,
  body: Schema.String,
  comments: Schema.Array(IssueComment)
})
/** A full issue from an adapter; see {@link IssueRecord}. */
export type IssueRecord = typeof IssueRecord.Type

/** An issue as the registry serves it: `truncated` is true when the registry cut `body` or `comments` to {@link ISSUE_SNAPSHOT_LIMITS}. */
export const IssueDetail = Schema.Struct({ ...IssueRecord.fields, truncated: Schema.Boolean })
/** A served issue; see {@link IssueDetail}. */
export type IssueDetail = typeof IssueDetail.Type

/** The adapter listed these open issues, newest first. */
export const Listed = Schema.TaggedStruct('Listed', { issues: Schema.Array(IssueSummary) })
/** A listing with issues; see {@link Listed}. */
export type Listed = typeof Listed.Type

/** The adapter could not answer; `message` is one line for the user. */
export const IssueUnavailable = Schema.TaggedStruct('Unavailable', { message: Schema.String })
/** An unanswered request; see {@link IssueUnavailable}. */
export type IssueUnavailable = typeof IssueUnavailable.Type

/** The adapter does not serve this directory. The registry omits it from listings. */
export const NotApplicable = Schema.TaggedStruct('NotApplicable', {})
/** A directory an adapter does not serve; see {@link NotApplicable}. */
export type NotApplicable = typeof NotApplicable.Type

/** The registry found the issue. */
export const Found = Schema.TaggedStruct('Found', { issue: IssueDetail })
/** A found issue; see {@link Found}. */
export type Found = typeof Found.Type

/** An adapter found the issue. */
export const AdapterFound = Schema.TaggedStruct('AdapterFound', { issue: IssueRecord })
/** A found issue from an adapter; see {@link AdapterFound}. */
export type AdapterFound = typeof AdapterFound.Type

/** What an adapter's `list` answers. */
export const IssueListing = Schema.Union([Listed, IssueUnavailable, NotApplicable])
/** An adapter's listing; see {@link IssueListing}. */
export type IssueListing = typeof IssueListing.Type

/** What the registry's `get` answers. */
export const IssueLookup = Schema.Union([Found, IssueUnavailable])
/** A registry lookup; see {@link IssueLookup}. */
export type IssueLookup = typeof IssueLookup.Type

/** What an adapter's `get` answers. */
export const AdapterIssueLookup = Schema.Union([AdapterFound, IssueUnavailable])
/** An adapter's lookup; see {@link AdapterIssueLookup}. */
export type AdapterIssueLookup = typeof AdapterIssueLookup.Type

/** One adapter's listing for a directory, as followers read it. `adapter` is the registering plugin's name. */
export const AdapterListing = Schema.Struct({
  adapter: Schema.String,
  label: Schema.String,
  listing: Schema.Union([Listed, IssueUnavailable])
})
/** One adapter's listing; see {@link AdapterListing}. */
export type AdapterListing = typeof AdapterListing.Type

/** The limits the registry clips a served issue to: body characters, comment count (the last ones are kept) and characters per comment. */
export const ISSUE_SNAPSHOT_LIMITS = { bodyChars: 20_000, comments: 20, commentChars: 2_000 }

/**
 * A source of issues. `list` returns open issues, newest first, at most 100. `list` and `get`
 * never fail: an adapter maps every failure to `Unavailable` with one line for the user, and a
 * directory it does not serve to `NotApplicable` (`list` only). An adapter returns the full
 * record and never sets `truncated`.
 */
export interface IssueAdapter {
  readonly label: string
  readonly list: (directory: string) => Effect.Effect<IssueListing>
  readonly get: (directory: string, id: string) => Effect.Effect<AdapterIssueLookup>
}
