import type { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import type { NewThreadWorkspace, ProjectWorkspaceOverride, WorkspaceSettings } from './calls'

const NO_OVERRIDE: ProjectWorkspaceOverride = { workspace: null, base: null }

const resolved = (
  settings: WorkspaceSettings,
  projectId: ProjectId
): { readonly workspace: NewThreadWorkspace; readonly base: string | null } => {
  const override = settings.projects[projectId] ?? NO_OVERRIDE
  const base = override.base ?? settings.defaults.base
  return {
    workspace: override.workspace ?? settings.defaults.workspace,
    base: base._tag === 'NamedBase' ? base.name : null
  }
}

/**
 * The branch name a new worktree in project `projectId` starts from by `settings`, or null for the
 * repository default. Each field of the project's override, when set, replaces dia's default.
 */
export const configuredBase = (settings: WorkspaceSettings, projectId: ProjectId): string | null =>
  resolved(settings, projectId).base

/**
 * The worktree a new thread in project `projectId` starts with by `settings`, or null to work in the
 * project's checkout. `base` is the configured branch name, or null for the repository default.
 * The result is assignable to `WorktreeStart`.
 */
export const defaultWorktree = (
  settings: WorkspaceSettings,
  projectId: ProjectId
): { readonly base: string | null } | null => {
  const { workspace, base } = resolved(settings, projectId)
  return workspace === 'Worktree' ? { base } : null
}
