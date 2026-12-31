import { HookKey, ServiceKey } from '@dia/plugin'
import type { ModelPreferences } from '@dia-plugin/dia-agent-adapters/models'
import {
  type Attachment,
  type Attention,
  PermissionMode,
  PermissionResponse,
  type PermissionRules,
  QuestionResponse,
  type SendMode,
  SessionId,
  ThinkingLevel
} from '@dia-plugin/dia-agent-adapters/session'
import { AgentName, type PaneConfig, TabOwner } from '@dia-plugin/dia-workspace/workspace'
import {
  type WorktreeCreateError,
  WorktreeInfo,
  type WorktreeReattachError
} from '@dia-plugin/dia-worktrees/worktrees'
import { Data, type Effect, type Option, Predicate, Schema, type Scope, type Stream } from 'effect'

/**
 * How a run's worktree is obtained. `Create` provisions a new worktree recorded under `label` on
 * Settings › Worktrees, on a branch started from `base` or from the project's `HEAD` when absent; `Reattach` re-adds the run's existing worktree from its {@link WorktreeInfo},
 * checking out its branch. Absent from a {@link RunSpec} means the run works in `sourceCwd`.
 */
export type WorktreeRequest =
  | { readonly _tag: 'Create'; readonly label: string; readonly base?: string }
  | { readonly _tag: 'Reattach'; readonly info: WorktreeInfo }

/**
 * What a run opens with: its id, the directory and model the user chose, the `backend` (adapter id) that holds the model, which the run keeps for life, how its worktree is
 * obtained, and the conversation it continues (`resume`), or none for a new one. `labels` and
 * `context` become the run's dia tool scope (see `ToolScope`); `context` must be
 * JSON-serialisable, because it is stored with the run. `systemPromptAppend` is appended to the
 * run's system prompt after dia's session additions, on every session the run opens.
 * `permissions` are added to the permission rules of every session the run opens.
 */
export interface RunSpec {
  readonly runId: string
  readonly sourceCwd: string
  readonly model: string
  readonly backend: string
  readonly thinkingLevel: ThinkingLevel
  readonly permissionMode: PermissionMode
  readonly worktree: WorktreeRequest | undefined
  readonly resume: Option.Option<SessionId>
  readonly labels?: ReadonlyArray<string>
  readonly context?: unknown
  readonly systemPromptAppend?: string
  readonly permissions?: PermissionRules
}

/**
 * What {@link Runs.start} starts: a run on adapter `backend` with no tab working in `cwd`, sent `text` at once, or
 * waiting for its first message when `text` is absent. `systemPromptAppend` is appended to the
 * run's system prompt and `permissions` are added to its sessions' permission rules, for its whole
 * life. `labels` and `context` become the run's dia tool scope; dia tools registered for that
 * scope receive `context` with every call. `context` must be JSON-serialisable.
 */
export interface StartRunOptions {
  readonly cwd: string
  readonly model: string
  readonly backend: string
  readonly thinkingLevel: ThinkingLevel
  readonly permissionMode: PermissionMode
  readonly text?: string
  readonly systemPromptAppend?: string
  readonly labels?: ReadonlyArray<string>
  readonly context?: unknown
  readonly permissions?: PermissionRules
}

/**
 * A conversation an agent harness holds, as `Runs.discoverSessions` reports it. `title` is the
 * harness's name for it and may be empty; `startedAt` is when it began, in epoch milliseconds;
 * `model` is the model value a session that resumes it is opened with, and `backend` is the id
 * of the adapter that holds it.
 */
export interface DiscoveredSession {
  readonly sessionId: SessionId
  readonly title: string
  readonly startedAt: number
  readonly model: string
  readonly backend: string
}

/** Answers a permission request with `response`. */
export const PermissionAnswer = Schema.TaggedStruct('PermissionAnswer', {
  response: PermissionResponse
})
/** Answers a clarifying question with `response`. */
export const QuestionAnswer = Schema.TaggedStruct('QuestionAnswer', { response: QuestionResponse })
/** Approves (`approved: true`) or rejects a plan review. */
export const PlanReviewAnswer = Schema.TaggedStruct('PlanReviewAnswer', {
  approved: Schema.Boolean
})
/** An answer to one open request of a run, matched to the request's kind. */
export const RunAnswer = Schema.Union([PermissionAnswer, QuestionAnswer, PlanReviewAnswer])
export type RunAnswer = typeof RunAnswer.Type

/** One open request of run `runId`, as the session raised it. Answer it with `Runs.answer`. */
export interface RunRequest {
  readonly runId: string
  readonly request: Attention.UserInputRequest
}

/** A run's status as `Runs.list` reports it; `waiting` means a request is open. */
export const RunStatus = Schema.Literals(['idle', 'running', 'waiting', 'archived'])
export type RunStatus = typeof RunStatus.Type

/**
 * One run as `Runs.list` reports it. `cwd` is where its session works (its worktree when it has
 * one); `backend` is its adapter id; `model`, `thinkingLevel` and `permissionMode` are the ones it opens with. `live` is true
 * while its session runs.
 */
export interface RunInfo {
  readonly runId: string
  readonly cwd: string
  /**
   * The directory the run was opened at. Equals `cwd` unless the run works in a worktree; then it
   * is the repository the worktree was made from, which outlives the run.
   */
  readonly sourceDirectory: string
  readonly model: string
  readonly backend: string
  readonly thinkingLevel: ThinkingLevel
  readonly permissionMode: PermissionMode
  readonly sessionId: Option.Option<SessionId>
  readonly status: RunStatus
  readonly live: boolean
}

/** Run `runId`'s conversation is now `sessionId`, or none when the one it resumed does not exist. */
export const RunSessionChanged = Schema.TaggedStruct('RunSessionChanged', {
  runId: Schema.String,
  sessionId: Schema.NullOr(SessionId)
})
/** Run `runId` changed its own permission mode to `mode` (a plan was approved). */
export const RunPermissionModeChanged = Schema.TaggedStruct('RunPermissionModeChanged', {
  runId: Schema.String,
  mode: PermissionMode
})
/**
 * Where `Runs.openInTab` puts a run's tab: in the project at `projectDirectory`, and, when `select`
 * is true, as the visible tab. A run working in a worktree of a project passes that project's
 * directory. With `owner`, the tab is listed by that plugin instead of the thread list, and is
 * named `name` (a generated name otherwise); a tab already shown without an owner is given to it.
 */
export const TabPlacement = Schema.Struct({
  projectDirectory: Schema.String,
  select: Schema.Boolean,
  owner: Schema.optional(TabOwner),
  name: Schema.optional(AgentName)
})
export type TabPlacement = typeof TabPlacement.Type

/**
 * Run `runId`, which has no tab, asks to be shown in a tab working in `directory`, in the project
 * at `projectDirectory`; the tab becomes the visible tab when `select` is true. `backend` is the
 * run's adapter id. `worktree` is the run's worktree, whose path is `directory`, or null when the
 * run works in its source directory.
 */
export const RunTabRequested = Schema.TaggedStruct('RunTabRequested', {
  runId: Schema.String,
  directory: Schema.String,
  worktree: Schema.NullOr(WorktreeInfo),
  ...TabPlacement.fields,
  model: Schema.String,
  backend: Schema.NonEmptyString,
  thinkingLevel: ThinkingLevel,
  permissionMode: PermissionMode,
  sessionId: Schema.NullOr(SessionId)
})
/**
 * Run `runId`'s row was deleted (`Runs.retire(runId, 'deleted')`). `sourceDirectory` is the
 * directory the run was opened at (see {@link RunInfo}); it may no longer exist.
 */
export const RunDeleted = Schema.TaggedStruct('RunDeleted', {
  runId: Schema.String,
  sourceDirectory: Schema.String
})
/** A change to a run that plugins follow through `Runs.changes`. */
export const RunChange = Schema.Union([
  RunSessionChanged,
  RunPermissionModeChanged,
  RunTabRequested,
  RunDeleted
])
export type RunChange = typeof RunChange.Type

/** `Runs.openInTab` named a run `dia-runs` holds no row for. */
export class RunNotFoundError extends Data.TaggedError('RunNotFoundError')<{
  readonly runId: string
}> {}

/** `Runs.open` named a run whose thread is ending (`Runs.end` ran and `Runs.retire` has not). */
export class RunEndingError extends Data.TaggedError('RunEndingError')<{
  readonly runId: string
}> {}

/** No loaded plugin provides {@link RunsKey}, so no run can be opened. */
export class RunsNotLoadedError extends Data.TaggedError('RunsNotLoadedError')<{
  readonly runId: string
}> {}

/** The working directory of one run, as a {@link RunLifecycleHook} receives it. */
export interface RunDirectory {
  readonly runId: string
  /** The project's directory (`RunSpec.sourceCwd`). */
  readonly projectDirectory: string
  /** Where the run works: its worktree's path, or `projectDirectory` for a run with no worktree. */
  readonly directory: string
  readonly worktree: Option.Option<WorktreeInfo>
}

/**
 * Work a plugin does while a run is open for a tab, when its working directory is created, and
 * before its thread ends. Add one with `Runs.addLifecycleHook` (ADR-0103, ADR-0105).
 */
export interface RunLifecycleHook {
  /**
   * For a run opened for a tab: called each time `open` makes run `directory.runId` live, before
   * `directoryCreated` and before `open` returns, and, when the hook is added, once for each run
   * made live that way that is still live. The provided scope is the run's and closes when the run
   * closes. Add finalizers and return; fork longer work. Must not call `open`, `close`, `end`,
   * `retire` or `addLifecycleHook`. A hook that dies is logged and does not fail `open` or
   * `addLifecycleHook`.
   */
  readonly opened: (directory: RunDirectory) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Called once per working directory dia creates for a run that `open` opens for a tab, after the
   * run is live and before an interrupted turn is continued. The provided scope is the run's and
   * closes when the run closes. Runs after every hook's `opened` for the same open. Acquire any
   * `holdRun` the hook needs before returning, and fork longer work. Must not call `open`,
   * `close`, `end`, `retire` or `addLifecycleHook`. A hook that dies is logged and does not fail
   * `open`.
   */
  readonly directoryCreated: (directory: RunDirectory) => Effect.Effect<void, never, Scope.Scope>
  /** Called by `Runs.end` after the run is closed and before its working directory is released. */
  readonly ending: (directory: RunDirectory) => Effect.Effect<void>
}

/** Options of `Runs.holdRun`. */
export interface RunHoldOptions {
  /** Shows the run as failed with this message while the hold is open. */
  readonly failure?: string
}

/**
 * Every agent session as a run, as `dia-runs` provides it under {@link RunsKey} (ADR-0074). A run
 * exists with or without a tab; a tab's run id is its pane id. Every method other than `open`,
 * `start` and `openInTab` logs and does nothing for a run that is not live or not known. Events a
 * run produces reach its event log in `dia-run-events` in the order its session emits them: a
 * turn's last message is committed before the `PaneAttentionChanged` that ends the turn.
 */
export interface Runs {
  /**
   * Opens run `spec.runId` unless it is live: provisions its worktree, starts its session and
   * stores its row. Returns the config it runs with. Opening a run whose stored status says a turn
   * was in progress resumes that turn.
   */
  readonly open: (
    spec: RunSpec
  ) => Effect.Effect<PaneConfig, WorktreeCreateError | WorktreeReattachError | RunEndingError>
  /** Starts a run with no tab and sends it `options.text` when given; returns its id. */
  readonly start: (options: StartRunOptions) => Effect.Effect<string>
  /**
   * Sends a user message to run `runId`, opening the run from its row when it is not live. During
   * a turn `queue` holds it until the turn ends and `steer` interrupts the turn so it runs next.
   */
  readonly send: (
    runId: string,
    text: string,
    mode: SendMode,
    attachments?: ReadonlyArray<Attachment>
  ) => Effect.Effect<void>
  /** Replaces the text (and attachments, when given) of queued message `messageId`. */
  readonly editQueued: (
    runId: string,
    messageId: string,
    text: string,
    attachments?: ReadonlyArray<Attachment>
  ) => Effect.Effect<void>
  /** Removes queued message `messageId`. */
  readonly removeQueued: (runId: string, messageId: string) => Effect.Effect<void>
  /** Sends queued message `messageId` now, interrupting a running turn. */
  readonly sendQueuedNow: (runId: string, messageId: string) => Effect.Effect<void>
  /** Answers open request `requestId` of run `runId`; an answer of the wrong kind is ignored. */
  readonly answer: (runId: string, requestId: string, answer: RunAnswer) => Effect.Effect<void>
  /** Every open request of every live run, now and after each change. */
  readonly requests: Stream.Stream<ReadonlyArray<RunRequest>>
  /**
   * The ids of the live runs that are busy, now and after each change of the set: a turn is in
   * progress and no request is open, or one or more background tasks run. A run waiting for the
   * user is not busy. A run `start` returned is busy before its session reports the turn.
   */
  readonly busy: Stream.Stream<ReadonlyArray<string>>
  /** Interrupts run `runId`'s turn. */
  readonly interrupt: (runId: string) => Effect.Effect<void>
  /** Resumes run `runId` when a usage limit parked it. */
  readonly resumeParked: (runId: string) => Effect.Effect<void>
  /**
   * Rewinds run `runId`'s files and conversation to the user message `messageUuid`, opening the
   * run from its row when it is not live.
   */
  readonly rewind: (
    runId: string,
    messageUuid: string,
    resumeAnchorUuid: string | undefined
  ) => Effect.Effect<void>
  /** Applies `level` to run `runId` from its next turn and stores it. */
  readonly setThinkingLevel: (runId: string, level: ThinkingLevel) => Effect.Effect<void>
  /** Applies `mode` to run `runId` at once and stores it. */
  readonly setPermissionMode: (runId: string, mode: PermissionMode) => Effect.Effect<void>
  /** Makes run `runId`'s next turn use `model` and stores it. */
  readonly setModel: (runId: string, model: string) => Effect.Effect<void>
  /** Completes when run `runId` has no turn in progress (at once for a run that is not live). */
  readonly awaitIdle: (runId: string) => Effect.Effect<void>
  /** Whether run `runId`'s session runs. */
  readonly isLive: (runId: string) => Effect.Effect<boolean>
  /** Ends run `runId`'s session; its row, status and worktree stay. */
  readonly close: (runId: string) => Effect.Effect<void>
  /**
   * Adds `hook` until the provided scope closes. Hooks run in the order they were added. Calls
   * the hook's `opened` for each run a tab `open` made live that is still live before returning.
   */
  readonly addLifecycleHook: (hook: RunLifecycleHook) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Records that run `runId`'s working directory was created outside `open` (an unarchive that
   * recreated its worktree), so its next `open` for a tab calls `directoryCreated`. Does nothing
   * for a run with no row.
   */
  readonly markDirectoryCreated: (runId: string) => Effect.Effect<void>
  /**
   * Closes run `runId`, then runs every hook's `ending` in the order the hooks were added. Until
   * the provided scope closes, `open`, `send` and every call that would reopen the run leave it
   * closed, and another `end` runs no hook. Does nothing for a run with no row. Call it before
   * releasing the run's worktree when its thread is archived or deleted, and close the scope after
   * `retire`; closing it without `retire` (the worktree was not removed) lets the run open again.
   */
  readonly end: (runId: string) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Keeps run `runId` from starting a turn from its message queue while the provided scope is
   * open; a queued message sent with `sendQueuedNow` is still sent. With `options.failure`, the run
   * also shows as failed with that message until the hold closes. Holds nest; the queue is sent
   * when the last closes. Does nothing for a run that is not live.
   */
  readonly holdRun: (
    runId: string,
    options?: RunHoldOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Closes run `runId` and marks it archived, or deletes its row and publishes {@link RunDeleted}.
   */
  readonly retire: (runId: string, as: 'archived' | 'deleted') => Effect.Effect<void>
  /** Every run with a row. */
  readonly list: Effect.Effect<ReadonlyArray<RunInfo>>
  /**
   * The id of every run with a row, including a row `list` leaves out because its stored spec
   * cannot be read; none when the rows cannot be read at all.
   */
  readonly runIds: Effect.Effect<Option.Option<ReadonlyArray<string>>>
  /**
   * Asks the owner of tabs to show run `runId` in a tab (a {@link RunTabRequested} change). Without
   * `placement` the tab joins the project at the run's directory and becomes the visible tab.
   */
  readonly openInTab: (
    runId: string,
    placement?: TabPlacement
  ) => Effect.Effect<void, RunNotFoundError>
  /** Every {@link RunChange} published after the stream is first pulled. */
  readonly changes: Stream.Stream<RunChange>
  /**
   * The conversations the agent harness holds whose working directory is `directory`. Never
   * fails: empty when there are none, they cannot be read, or the adapter cannot list them.
   */
  readonly discoverSessions: (directory: string) => Effect.Effect<ReadonlyArray<DiscoveredSession>>
  /**
   * The model a caller with no choice of its own starts a run with: the stored default selection,
   * else the first model of the first adapter, in registry order, whose catalog is ready with a
   * model, waiting for catalogs to load. None only when no adapter is registered.
   */
  readonly defaultSelection: Effect.Effect<Option.Option<ModelPreferences.ModelSelection>>
}

const RUNS_FUNCTIONS = [
  'open',
  'start',
  'send',
  'editQueued',
  'removeQueued',
  'sendQueuedNow',
  'answer',
  'interrupt',
  'resumeParked',
  'rewind',
  'setThinkingLevel',
  'setPermissionMode',
  'setModel',
  'awaitIdle',
  'isLive',
  'close',
  'addLifecycleHook',
  'markDirectoryCreated',
  'end',
  'holdRun',
  'retire',
  'openInTab',
  'discoverSessions'
] as const

const isRuns = (value: unknown): value is Runs =>
  RUNS_FUNCTIONS.every(
    (member) => Predicate.hasProperty(value, member) && Predicate.isFunction(value[member])
  ) &&
  Predicate.hasProperty(value, 'busy') &&
  Predicate.hasProperty(value, 'defaultSelection')

/**
 * The key `dia-runs` provides {@link Runs} under, named `runs`. A value counts as provided when
 * every method of {@link Runs} is a function and it has `busy` and `defaultSelection`. Read it with `ctx.whenProvided`.
 */
export const RunsKey = ServiceKey.make('runs', isRuns)

/**
 * Adds lines to the system prompt of each session `dia-runs` opens. The input is the run's id and
 * working directory. The result is the lines in the order they follow the meta repo's text. Add one
 * with `ctx.intercept(SystemPromptHook, (input, next) => Effect.map(next, (lines) => [...lines, line]))`.
 */
export const SystemPromptHook = HookKey.make<
  { readonly runId: string; readonly directory: string },
  ReadonlyArray<string>
>('runs.systemPrompt')
