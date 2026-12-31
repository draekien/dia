import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'
import { PaneChatSnapshot } from './chat'
import { StoredEvent } from './events'
import { RunSummary } from './summaries'

/** A run's chat state and the sequence of the last event in it; the first update of a follow. */
export const RunChatSnapshot = Schema.TaggedStruct('RunChatSnapshot', {
  snapshot: PaneChatSnapshot
})
export type RunChatSnapshot = typeof RunChatSnapshot.Type

/** One event of the followed run, committed after the snapshot, with its `sequence`. */
export const RunEventCommitted = Schema.TaggedStruct('RunEventCommitted', {
  sequence: Schema.Int,
  event: StoredEvent
})
export type RunEventCommitted = typeof RunEventCommitted.Type

/** What {@link FollowRunChat} streams: a {@link RunChatSnapshot}, then {@link RunEventCommitted}s. */
export const RunChatUpdate = Schema.Union([RunChatSnapshot, RunEventCommitted])
export type RunChatUpdate = typeof RunChatUpdate.Type

/**
 * Follows run `runId`'s chat from a renderer entry with
 * `followHost('dia-run-events', FollowRunChat, { runId })`: its snapshot first, then each event of
 * `runId` committed after the snapshot, in sequence order. Fold the events onto the snapshot's
 * state with `reducePaneChat`. A resubscription starts again from a snapshot.
 */
export const FollowRunChat = Rpc.make('FollowRunChat', {
  payload: { runId: Schema.String },
  success: RunChatUpdate,
  stream: true
})

/** Every run summary as it is now; the first update of a follow. */
export const RunSummariesSnapshot = Schema.TaggedStruct('RunSummariesSnapshot', {
  summaries: Schema.Array(RunSummary)
})
export type RunSummariesSnapshot = typeof RunSummariesSnapshot.Type

/** The new summary of one pane, added or changed after the snapshot. */
export const RunSummaryChanged = Schema.TaggedStruct('RunSummaryChanged', {
  summary: RunSummary
})
export type RunSummaryChanged = typeof RunSummaryChanged.Type

/** What {@link FollowRunSummaries} streams: a {@link RunSummariesSnapshot}, then {@link RunSummaryChanged}s. */
export const RunSummariesUpdate = Schema.Union([RunSummariesSnapshot, RunSummaryChanged])
export type RunSummariesUpdate = typeof RunSummariesUpdate.Type

/**
 * Follows every pane's one-line summary from a renderer entry with
 * `followHost('dia-run-events', FollowRunSummaries, {})`: a snapshot first, then one change per
 * summary that is added or changes. A removed pane sends nothing. A resubscription starts again
 * from a snapshot.
 */
export const FollowRunSummaries = Rpc.make('FollowRunSummaries', {
  payload: {},
  success: RunSummariesUpdate,
  stream: true
})
