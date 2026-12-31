import { Uuid } from '@dia/plugin'
import { TerminalOpenError } from '@dia-plugin/dia-terminals/terminals'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** The name `dia-thread-scripts` serves its calls and transcript items under. */
export const THREAD_SCRIPTS_PLUGIN = 'dia-thread-scripts'

/** The `kind` of the transcript item that shows one {@link ScriptBatch}. */
export const SCRIPT_BATCH_KIND = 'script-batch'

/** The id of one thread script; it stays the same when the script is renamed or edited. */
export const ScriptId = Uuid.pipe(Schema.brand('ScriptId'))
/** A thread script's id; see {@link ScriptId}. */
export type ScriptId = typeof ScriptId.Type

/**
 * Runs when a thread's folder is created, and holds the thread's queued messages until it ends.
 * `onFailure: 'Stop'` skips the scripts after it and shows the thread as failed when it exits
 * non-zero; `'Continue'` runs them.
 */
export const BlockingSetup = Schema.TaggedStruct('BlockingSetup', {
  onFailure: Schema.Literals(['Stop', 'Continue'])
})
/** Runs when a thread's folder is created, while the next scripts start and the thread works. */
export const AsyncSetup = Schema.TaggedStruct('AsyncSetup', {})
/** Runs before a thread's folder is released, when the thread is archived or deleted. */
export const Teardown = Schema.TaggedStruct('Teardown', {})
/** Runs only when the user presses its Run button. */
export const ManualOnly = Schema.TaggedStruct('ManualOnly', {})

/** When a thread script runs on its own. */
export const ScriptTrigger = Schema.Union([BlockingSetup, AsyncSetup, Teardown, ManualOnly])
/** When a thread script runs on its own; see {@link ScriptTrigger}. */
export type ScriptTrigger = typeof ScriptTrigger.Type

const Text = Schema.Trim.check(Schema.isNonEmpty())

/**
 * One command a project runs in its threads' folders. `worktreeOnly` skips it in a thread that
 * works in the project's own checkout.
 */
export const ThreadScript = Schema.Struct({
  id: ScriptId,
  name: Text,
  command: Text,
  worktreeOnly: Schema.Boolean,
  trigger: ScriptTrigger
})
/** One thread script; see {@link ThreadScript}. */
export type ThreadScript = typeof ThreadScript.Type

/** A project's thread scripts in the order they run. */
export const ProjectScripts = Schema.Array(ThreadScript)
/** A project's thread scripts; see {@link ProjectScripts}. */
export type ProjectScripts = typeof ProjectScripts.Type

/** Every project's thread scripts, as `<dataDir>/settings.json` stores them. */
export const ThreadScriptsSettings = Schema.Struct({
  projects: Schema.Record(ProjectId, ProjectScripts)
})
/** The saved thread scripts settings; see {@link ThreadScriptsSettings}. */
export type ThreadScriptsSettings = typeof ThreadScriptsSettings.Type

/** The settings before any script is saved. */
export const EMPTY_THREAD_SCRIPTS_SETTINGS: ThreadScriptsSettings = { projects: {} }

/** A script of a batch that has not started. */
export const ScriptWaiting = Schema.TaggedStruct('ScriptWaiting', {})
/** A script of a batch whose process runs. */
export const ScriptRunning = Schema.TaggedStruct('ScriptRunning', {})
/** A script that exited with code 0. */
export const ScriptSucceeded = Schema.TaggedStruct('ScriptSucceeded', {})
/** A script that exited with `exitCode`, not 0, or could not start (`exitCode` -1). */
export const ScriptFailed = Schema.TaggedStruct('ScriptFailed', { exitCode: Schema.Int })
/** A teardown script that ran past its time limit and was killed. */
export const ScriptTimedOut = Schema.TaggedStruct('ScriptTimedOut', {})
/** A script that did not run because a blocking script before it failed with `Stop`. */
export const ScriptSkipped = Schema.TaggedStruct('ScriptSkipped', {})
/** A script the user stopped, or that was running when its thread closed or dia quit. */
export const ScriptStopped = Schema.TaggedStruct('ScriptStopped', {})

/** Where one script of a batch stands. */
export const ScriptRunState = Schema.Union([
  ScriptWaiting,
  ScriptRunning,
  ScriptSucceeded,
  ScriptFailed,
  ScriptTimedOut,
  ScriptSkipped,
  ScriptStopped
])
/** Where one script of a batch stands; see {@link ScriptRunState}. */
export type ScriptRunState = typeof ScriptRunState.Type

/** Whether a script in `state` has not finished yet: it is waiting to start or running. */
export const isUnfinished = (state: ScriptRunState) =>
  state._tag === 'ScriptWaiting' || state._tag === 'ScriptRunning'

/** One script of a batch as it ran: its name and command then, its state, and how long it ran. */
export const ScriptRun = Schema.Struct({
  scriptId: ScriptId,
  name: Schema.String,
  command: Schema.String,
  state: ScriptRunState,
  durationMs: Schema.optional(Schema.Finite)
})
/** One script of a batch; see {@link ScriptRun}. */
export type ScriptRun = typeof ScriptRun.Type

/** Whether a batch ran a thread's setup scripts or its teardown scripts. */
export const BatchPhase = Schema.Literals(['Setup', 'Teardown'])
/** A batch's phase; see {@link BatchPhase}. */
export type BatchPhase = typeof BatchPhase.Type

/**
 * The scripts one trigger ran for run `runId`, in order. Each batch is one transcript item whose
 * `itemId` is `batchId`.
 */
export const ScriptBatch = Schema.Struct({
  batchId: Schema.String,
  runId: Schema.String,
  phase: BatchPhase,
  scripts: Schema.NonEmptyArray(ScriptRun)
})
/** One batch of scripts; see {@link ScriptBatch}. */
export type ScriptBatch = typeof ScriptBatch.Type

/** A batch that keeps none of its thread's queued messages waiting. */
export const NotHolding = Schema.TaggedStruct('NotHolding', {})
/** Queued messages wait until the batch's last blocking setup script finishes. */
export const HoldingForSetup = Schema.TaggedStruct('HoldingForSetup', {})
/**
 * Blocking script `scriptName` failed or was stopped with `onFailure: 'Stop'`; queued messages
 * wait for Retry or Send anyway. `scriptName` is the script's name when the batch was created.
 */
export const HoldingAfterFailure = Schema.TaggedStruct('HoldingAfterFailure', {
  scriptName: Schema.String
})

/** Why a batch keeps its thread's queued messages waiting. */
export const BatchHold = Schema.Union([NotHolding, HoldingForSetup, HoldingAfterFailure])
/** Why a batch keeps its thread's queued messages waiting; see {@link BatchHold}. */
export type BatchHold = typeof BatchHold.Type

/**
 * A batch as its transcript item shows it: `output` maps each script id to the last 256 KiB of
 * its output; `canRetry` is true when Retry would rerun it; `hold` says whether, and why, it keeps
 * the thread's queued messages from being sent.
 */
export const ScriptBatchView = Schema.Struct({
  batch: ScriptBatch,
  output: Schema.Record(Schema.String, Schema.String),
  canRetry: Schema.Boolean,
  hold: BatchHold
})
/** A batch as its transcript item shows it; see {@link ScriptBatchView}. */
export type ScriptBatchView = typeof ScriptBatchView.Type

/** Streams project `projectId`'s scripts now, then after each change. */
export const FollowProjectScripts = Rpc.make('FollowProjectScripts', {
  payload: { projectId: ProjectId },
  success: ProjectScripts,
  stream: true
})

/** One place earlier (`-1`) or later (`1`) in a project's script list. */
export const MoveDirection = Schema.Literals([-1, 1])
/** See {@link MoveDirection}. */
export type MoveDirection = typeof MoveDirection.Type

/**
 * Moves script `scriptId` of project `projectId` one place by `by` in the saved list. Does nothing
 * when the move would leave the list or the script is not saved.
 */
export const MoveScript = Rpc.make('MoveScript', {
  payload: { projectId: ProjectId, scriptId: ScriptId, by: MoveDirection }
})

/** Removes script `scriptId` from project `projectId`'s saved list. Does nothing when it is not saved. */
export const RemoveScript = Rpc.make('RemoveScript', {
  payload: { projectId: ProjectId, scriptId: ScriptId }
})

/**
 * Replaces the saved script with `script.id` in project `projectId`'s list, or appends `script`
 * when none has that id.
 */
export const SaveScript = Rpc.make('SaveScript', {
  payload: { projectId: ProjectId, script: ThreadScript }
})

/** Streams batch `batchId` now, then after each change. Emits nothing for an unknown batch. */
export const FollowScriptBatch = Rpc.make('FollowScriptBatch', {
  payload: { batchId: Schema.String },
  success: ScriptBatchView,
  stream: true
})

/**
 * Reruns a setup batch of a live thread from its first failed, stopped or skipped script, as a
 * new batch. Does nothing, with a logged warning, when the batch has no such script or its
 * thread is not live.
 */
export const RetrySetup = Rpc.make('RetrySetup', { payload: { batchId: Schema.String } })

/** Lets a batch's thread send its queued messages now. Does nothing for a batch that is not holding. */
export const SendAnyway = Rpc.make('SendAnyway', { payload: { batchId: Schema.String } })

/** Kills script `scriptId` of batch `batchId` and records it as stopped. Does nothing unless it runs. */
export const StopScript = Rpc.make('StopScript', {
  payload: { batchId: Schema.String, scriptId: ScriptId }
})

/** Opens a terminal in run `runId`'s folder running script `scriptId` of the run's project. */
export const RunScriptInTerminal = Rpc.make('RunScriptInTerminal', {
  payload: { runId: Schema.String, scriptId: ScriptId },
  error: TerminalOpenError
})
