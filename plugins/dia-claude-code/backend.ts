import type { AgentBackend } from '@dia-plugin/dia-agent-adapters/backend'
import { Effect } from 'effect'
import { CLAUDE_CODE_ATTACHMENT_TYPES } from './attachments'
import type { ClaudeInstall } from './claude-install'
import { discoverSessions } from './discovery'
import type { ClaudeHealth } from './health'
import type { LiveSessions } from './live-sessions'
import { readDisabledPermissionModes } from './permission-settings'
import type { ClaudePlanUsage } from './plan-usage'
import { openClaudeCodeSession } from './session'
import { listSlashCommands } from './slash-commands'
import { readHistory, readTranscriptAfter, transcriptInfo } from './transcript'

/**
 * The {@link AgentBackend} that drives the user's Claude Code install through the Agent SDK.
 * Each session it opens lives in the scope it is opened in and runs the path `install` resolves
 * at that moment. `catalog` is the model list from `makeModelCatalog`; `health` is the install's
 * health from `makeClaudeHealth`, built over the same `install`; `planUsage` is the account's plan
 * usage from `makeClaudePlanUsage`, which every session feeds its SDK messages.
 */
export const makeClaudeCodeBackend = (deps: {
  readonly catalog: Pick<AgentBackend, 'models' | 'refreshModels'>
  readonly install: ClaudeInstall
  readonly health: ClaudeHealth
  readonly planUsage: ClaudePlanUsage
  readonly sessions: LiveSessions
}): AgentBackend => ({
  openSession: (options) =>
    openClaudeCodeSession(
      options,
      deps.install,
      deps.health.reportStartupFailure,
      deps.planUsage.observe,
      deps.sessions.register
    ),
  readHistory,
  transcriptInfo,
  readTranscriptAfter,
  models: deps.catalog.models,
  refreshModels: deps.catalog.refreshModels,
  status: deps.health.status,
  checkHealth: () => deps.health.check,
  setInstallPath: (path) =>
    deps.install.setOverride(path).pipe(Effect.andThen(deps.health.recheck)),
  disabledPermissionModes: readDisabledPermissionModes,
  slashCommands: listSlashCommands(deps.install),
  attachmentTypes: () => Effect.succeed(CLAUDE_CODE_ATTACHMENT_TYPES),
  discoverSessions,
  planUsage: deps.planUsage
})
