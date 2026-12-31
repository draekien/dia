import { Schema } from 'effect'
import { Attachment } from './attachment'

/**
 * Id of an agent conversation, as the agent backend reports it. Persist it to resume the
 * conversation later; create one only by decoding a persisted value or with `SessionId.make`
 * where the agent reports a new id.
 */
export const SessionId = Schema.String.pipe(Schema.brand('SessionId'))
export type SessionId = typeof SessionId.Type

/**
 * A single turn in a pane's conversation history, as exchanged with Claude.
 * Use to append to or read `PaneRecord.history`. `checkpointUuid`, when present,
 * is the Agent SDK message id anchoring a rewindable file checkpoint to this
 * user turn (see ADR-0018); absent on assistant turns and on user turns that
 * carry no checkpoint (e.g. tool results). `resumeAnchorUuid`, present alongside
 * `checkpointUuid` when a prior assistant turn exists, is that assistant turn's
 * id — the point the conversation branches at on rewind; absent for the first
 * turn of a conversation. `attachments` are the images a user turn carried;
 * absent means none.
 */
export const ConversationMessage = Schema.Struct({
  role: Schema.Literals(['user', 'assistant']),
  content: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  checkpointUuid: Schema.optional(Schema.String),
  resumeAnchorUuid: Schema.optional(Schema.String)
})
export type ConversationMessage = typeof ConversationMessage.Type

/**
 * A reasoning effort the agent can cap adaptive thinking at, from least to most effort. A model
 * supports some or all of them; see `ModelOption.effortLevels`.
 */
export const EffortLevel = Schema.Literals(['low', 'medium', 'high', 'xhigh', 'max'])
export type EffortLevel = typeof EffortLevel.Type

/**
 * How much extended thinking the pane's agent should do. `off` disables it,
 * `adaptive` lets Claude decide when and how much to think, and an
 * {@link EffortLevel} guides adaptive thinking's depth. Consumed by the pane
 * process to derive the Agent SDK `thinking`/`effort` query options.
 */
export const ThinkingLevel = Schema.Literals(['off', 'adaptive', ...EffortLevel.literals])
export type ThinkingLevel = typeof ThinkingLevel.Type

/**
 * The thinking level a pane starts with when the user does not choose one, and the level a
 * persisted pane config without one decodes to: `medium`.
 */
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = 'medium'

/**
 * How much autonomy a pane's agent has over tool use. `default` prompts for
 * dangerous operations, `plan` plans without executing tools, `acceptEdits`
 * auto-accepts file edits, `auto` lets a model classifier approve/deny prompts,
 * `dontAsk` denies anything not pre-approved instead of prompting, and
 * `bypassPermissions` runs tools without prompts. Maps onto the Agent SDK's
 * `permissionMode` query option and its live `setPermissionMode`.
 */
export const PermissionMode = Schema.Literals([
  'default',
  'plan',
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions'
])
export type PermissionMode = typeof PermissionMode.Type

/**
 * The permission modes a pane may be *created* in: {@link PermissionMode}
 * without `plan`. A pane never starts in plan mode (the user only switches into
 * it mid-session), which guarantees there is always a non-plan mode to restore
 * when a plan is approved. Use for pane-creation inputs; use the full
 * {@link PermissionMode} for a live pane's current mode.
 */
export const StartupPermissionMode = Schema.Literals([
  'default',
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions'
])
export type StartupPermissionMode = typeof StartupPermissionMode.Type

/**
 * The permission mode a pane's config falls back to when a persisted record
 * predates the field: `default`, the most conservative mode.
 */
export const DEFAULT_PERMISSION_MODE: PermissionMode = 'default'
