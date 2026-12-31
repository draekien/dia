import { ServiceKey } from '@dia/plugin'
import type { OutboundMessage } from '@dia-plugin/dia-agent-adapters/session'
import { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import { Data, Effect, type Option, Predicate, Schema, type Scope, Stream } from 'effect'
import type { NonEmptyReadonlyArray } from 'effect/Array'
import type { PaneChatSnapshot } from './chat'
import type { CommittedEvent, StoredEvent } from './events'

/** An event to append, with the SDK message uuid it came from when it came from one. */
export interface AppendEntry {
  readonly event: StoredEvent
  readonly sourceUuid?: string
}

/** A write to the run event log failed; the failing method states what stays stored. */
export class RunEventWriteError extends Data.TaggedError('RunEventWriteError')<{
  readonly cause: unknown
}> {}

/** A read of the run event log failed. */
export class RunEventReadError extends Data.TaggedError('RunEventReadError')<{
  readonly cause: unknown
}> {}

/**
 * Where catch-up resumes reading SDK session `sessionId`'s transcript: after entry `lastUuid`,
 * when the file's size (`fileSize`, bytes) or modification time (`mtimeMs`, epoch ms) differs.
 */
export const TranscriptCursor = Schema.Struct({
  sessionId: SessionId,
  lastUuid: Schema.String,
  fileSize: Schema.Int,
  mtimeMs: Schema.Int
})
/** A transcript cursor; see {@link TranscriptCursor}. */
export type TranscriptCursor = typeof TranscriptCursor.Type

/** What {@link RunEvents.record} needs to know about the session it records. */
export interface RecordingOptions {
  /** The run the session belongs to; a tab's run id is its pane id until `dia-runs` exists. */
  readonly runId: string
  /** The session's working directory, where its transcript is found. */
  readonly cwd: string
  /** The SDK session the run resumes, or none for a new conversation. */
  readonly resume: Option.Option<SessionId>
}

/**
 * The run event log, item projection and chat snapshots, as the `dia-run-events` plugin provides
 * them under {@link RunEventsKey}. A run id is a string; a tab's run id is its pane id.
 */
export interface RunEvents {
  /**
   * Appends `events` to run `runId`'s log in order, in one transaction, and updates the run's
   * items. `sourceUuid` is the SDK message uuid an event came from; an event whose `sourceUuid` and
   * item are already stored is skipped. Returns one entry per input event: `Some(sequence)` when
   * appended, `None` when skipped. Sequences increase but are not contiguous. Every appended event
   * is offered to `committed` once the transaction commits. Appending `AgentArchived` also deletes,
   * for good, the run's streaming `MessageUpdated` and `ReasoningUpdated` events that a later event
   * of the same item replaced. Fails with {@link RunEventWriteError}, and then nothing from the
   * batch is stored, deleted or offered.
   */
  readonly append: (
    runId: string,
    events: ReadonlyArray<AppendEntry>
  ) => Effect.Effect<ReadonlyArray<Option.Option<number>>, RunEventWriteError>
  /**
   * Every event committed from now on, by any run, in sequence order. Each subscriber receives the
   * events committed after it subscribed; none is dropped.
   */
  readonly committed: Stream.Stream<CommittedEvent>
  /**
   * Subscribes at once, in the calling scope, and returns every event committed after the call,
   * by any run, in sequence order. Use it, not `committed`, to read a run's state and then follow
   * the events after it: `committed` subscribes only when it is first pulled, so events committed
   * in between are missed.
   */
  readonly subscribe: Effect.Effect<Stream.Stream<CommittedEvent>, never, Scope.Scope>
  /**
   * The events of run `runId` whose tag is one of `tags`, in sequence order. An event that does not
   * decode is left out and logged. Fails with {@link RunEventReadError} when the log cannot be read.
   */
  readonly readTagged: (
    runId: string,
    tags: NonEmptyReadonlyArray<StoredEvent['_tag']>
  ) => Effect.Effect<ReadonlyArray<CommittedEvent>, RunEventReadError>
  /** The highest sequence of any run, or 0 when none has an event. */
  readonly highestSequence: Effect.Effect<number, RunEventReadError>
  /** The highest sequence when this provider started, before it accepted any append. */
  readonly startSequence: number
  /**
   * Starts recording one session of run `options.runId`. Call it before the session starts.
   * Returns the function to call with every `OutboundMessage` the session emits, in order.
   * Recording lives in the surrounding scope; closing it writes the final state of unfinished
   * items. The function never fails: a failed write is logged. When `resume` is some, first
   * imports the entries of that session's transcript the run has not stored.
   */
  readonly record: (
    options: RecordingOptions
  ) => Effect.Effect<(message: OutboundMessage) => Effect.Effect<void>, never, Scope.Scope>
  /**
   * The run's chat state and the sequence of the last event in it. A workspace tab with no state
   * yet is seeded first; an id never seeded gets the empty state at sequence 0.
   */
  readonly snapshot: (runId: string) => Effect.Effect<PaneChatSnapshot>
  /**
   * Builds the run's chat state from its stored log unless it has one, first importing the turns
   * its transcript holds that are not stored (turns added outside dia). Call it before a session for
   * the run starts.
   */
  readonly seed: (runId: string) => Effect.Effect<void>
  /**
   * Drops the in-memory chat state of a run that is not a workspace tab, such as a detached
   * session's. Deletes no event. Does nothing for a workspace tab or an id with no state.
   */
  readonly release: (runId: string) => Effect.Effect<void>
}

const functionMembers = ['append', 'readTagged', 'record', 'snapshot', 'seed', 'release'] as const

const isRunEvents = (value: unknown): value is RunEvents =>
  functionMembers.every(
    (member) => Predicate.hasProperty(value, member) && Predicate.isFunction(value[member])
  ) &&
  Predicate.hasProperty(value, 'committed') &&
  Stream.isStream(value.committed) &&
  Predicate.hasProperty(value, 'subscribe') &&
  Effect.isEffect(value.subscribe) &&
  Predicate.hasProperty(value, 'highestSequence') &&
  Effect.isEffect(value.highestSequence) &&
  Predicate.hasProperty(value, 'startSequence') &&
  Predicate.isNumber(value.startSequence)

/**
 * The key `dia-run-events` provides {@link RunEvents} under, named `runEvents`. A value whose
 * members do not have the shapes {@link RunEvents} names reads as not provided.
 */
export const RunEventsKey = ServiceKey.make('runEvents', isRunEvents)
