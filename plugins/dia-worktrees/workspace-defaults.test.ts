import { ProjectId } from '@dia/plugin'
import { describe, expect, it } from 'vitest'
import { NamedBase, RepositoryDefaultBase, type WorkspaceSettings } from './calls'
import { configuredBase, defaultWorktree } from './workspace-defaults'

const DIA = ProjectId.make('11111111-1111-4111-8111-111111111111')
const SKILLS = ProjectId.make('22222222-2222-4222-8222-222222222222')

const worktreeByDefault: WorkspaceSettings = {
  defaults: { workspace: 'Worktree', base: RepositoryDefaultBase.make({}) },
  projects: {},
  worktreesFolder: null
}

describe('defaultWorktree', () => {
  it('starts a worktree from the repository default when dia defaults to Worktree and the project has no override', () => {
    expect(defaultWorktree(worktreeByDefault, DIA)).toEqual({ base: null })
  })

  it('works in the checkout when dia defaults to Checkout and the project has no override', () => {
    const settings: WorkspaceSettings = {
      ...worktreeByDefault,
      defaults: { ...worktreeByDefault.defaults, workspace: 'Checkout' }
    }

    expect(defaultWorktree(settings, DIA)).toBeNull()
  })

  it("uses the project's Checkout override over dia's Worktree default", () => {
    const settings: WorkspaceSettings = {
      ...worktreeByDefault,
      projects: { [SKILLS]: { workspace: 'Checkout', base: null } },
      worktreesFolder: null
    }

    expect(defaultWorktree(settings, SKILLS)).toBeNull()
    expect(defaultWorktree(settings, DIA)).toEqual({ base: null })
  })

  it("keeps dia's workspace and uses the project's base when only the base is overridden", () => {
    const settings: WorkspaceSettings = {
      ...worktreeByDefault,
      projects: { [DIA]: { workspace: null, base: NamedBase.make({ name: 'origin/feat/x' }) } },
      worktreesFolder: null
    }

    expect(defaultWorktree(settings, DIA)).toEqual({ base: 'origin/feat/x' })
  })
})

describe('configuredBase', () => {
  it("names dia's default branch when the project has no override", () => {
    const settings: WorkspaceSettings = {
      defaults: { workspace: 'Checkout', base: NamedBase.make({ name: 'origin/develop' }) },
      projects: {},
      worktreesFolder: null
    }

    expect(configuredBase(settings, DIA)).toBe('origin/develop')
  })

  it("is null when the project overrides dia's named branch with the repository default", () => {
    const settings: WorkspaceSettings = {
      defaults: { workspace: 'Checkout', base: NamedBase.make({ name: 'origin/develop' }) },
      projects: { [DIA]: { workspace: null, base: RepositoryDefaultBase.make({}) } },
      worktreesFolder: null
    }

    expect(configuredBase(settings, DIA)).toBeNull()
  })
})
