import type { ProjectId } from '@dia/plugin'
import type {
  NewThreadWorkspace,
  ProjectWorkspaceOverride,
  WorkspaceSettings,
  WorktreeBaseSetting
} from './calls'

const NO_OVERRIDE: ProjectWorkspaceOverride = { workspace: null, base: null }

const resolved = (
  settings: WorkspaceSettings,
  projectId: ProjectId
): { readonly workspace: NewThreadWorkspace; readonly base: WorktreeBaseSetting } => {
  const override = settings.projects[projectId] ?? NO_OVERRIDE
  return {
    workspace: override.workspace ?? settings.defaults.workspace,
    base: override.base ?? settings.defaults.base
  }
}

/**
 * The branch name a new worktree in project `projectId` starts from by `settings`, or null for the
 * repository default. Each field of the project's override, when set, replaces dia's default.
 */
export const configuredBase = (
  settings: WorkspaceSettings,
  projectId: ProjectId
): string | null => {
  const { base } = resolved(settings, projectId)
  return base._tag === 'NamedBase' ? base.name : null
}

/**
 * The worktree a new thread in project `projectId` starts with by `settings`, or null to work in the
 * project's checkout. `base` is the configured branch name, or null for the repository default.
 * The result is assignable to `WorktreeStart`.
 */
export const defaultWorktree = (
  settings: WorkspaceSettings,
  projectId: ProjectId
): { readonly base: string | null } | null =>
  resolved(settings, projectId).workspace === 'Worktree'
    ? { base: configuredBase(settings, projectId) }
    : null
