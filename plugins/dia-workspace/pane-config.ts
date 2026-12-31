import { Uuid } from '@dia/plugin'
import { LEGACY_ADAPTER_ID } from '@dia-plugin/dia-agent-adapters/models'
import {
  DEFAULT_PERMISSION_MODE,
  DEFAULT_THINKING_LEVEL,
  PermissionMode,
  ThinkingLevel
} from '@dia-plugin/dia-agent-adapters/session'
import { WorktreeInfo } from '@dia-plugin/dia-worktrees/worktrees'
import { Effect, Schema } from 'effect'

/** Identifier for a pane: the `paneId` of its `PaneConfig`, unique across the workspace. */
export type PaneId = string

/**
 * The configuration needed to start or restore a pane: its identity, working
 * directory, model, thinking level, permission mode, and optional worktree
 * binding. Pass this when creating a new pane or persisting/restoring one across
 * sessions. `thinkingLevel` and `permissionMode` default (to
 * {@link DEFAULT_THINKING_LEVEL} / {@link DEFAULT_PERMISSION_MODE}) when absent,
 * so records persisted before they existed still decode.
 */
export const PaneConfig = Schema.Struct({
  paneId: Uuid,
  cwd: Schema.String,
  model: Schema.String,
  backend: Schema.NonEmptyString.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(LEGACY_ADAPTER_ID))
  ),
  thinkingLevel: ThinkingLevel.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_THINKING_LEVEL))
  ),
  permissionMode: PermissionMode.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_PERMISSION_MODE))
  ),
  worktree: Schema.optional(WorktreeInfo)
})
export type PaneConfig = typeof PaneConfig.Type
