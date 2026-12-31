// @vitest-environment jsdom

import type { BranchList } from '@dia-plugin/dia-git/calls'
import { type Project, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Effect, Option, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NamedBase, RepositoryDefaultBase, type WorkspaceSettings } from './calls'
import {
  makeWorkspaceSettingsAtom,
  ProjectWorkspaceSection,
  WorkspaceDefaultsSection
} from './new-thread-settings'

const PROJECT = ProjectId.make('11111111-1111-4111-8111-111111111111')

const BRANCHES: BranchList = {
  head: { _tag: 'OnBranch', branch: 'main' },
  defaultBase: 'origin/main',
  branches: [
    { name: 'main', remote: null },
    { name: 'origin/main', remote: 'origin' }
  ]
}

const host = vi.hoisted(() => ({
  settings: undefined as unknown,
  calls: [] as Array<[string, unknown]>
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  followHost: () => Stream.make(Option.some(host.settings)),
  callHost: (_target: unknown, rpc: { readonly _tag: string }, payload: unknown) => {
    host.calls.push([rpc._tag, payload])
    return rpc._tag === 'ReadBranches' ? Effect.succeed(BRANCHES) : Effect.void
  }
}))

const project = (isGitRepo: boolean): Project => ({
  projectId: PROJECT,
  directory: 'F:/Dev/skills',
  directoryKey: 'f:/dev/skills',
  displayName: 'skills',
  isGitRepo
})

const saves = (tag: string) => host.calls.filter(([called]) => called === tag).map(([, p]) => p)

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  host.calls = []
  host.settings = {
    defaults: { workspace: 'Worktree', base: RepositoryDefaultBase.make({}) },
    projects: {},
    worktreesFolder: null
  } satisfies WorkspaceSettings
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const atom = () => makeWorkspaceSettingsAtom({ name: 'dia-worktrees' })

describe('WorkspaceDefaultsSection', () => {
  it("saves Checkout as dia's default workspace when it is picked", async () => {
    render(<WorkspaceDefaultsSection settingsAtom={atom()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Checkout' }))

    expect(saves('SetWorkspaceDefaults')).toEqual([
      { defaults: { workspace: 'Checkout', base: { _tag: 'RepositoryDefaultBase' } } }
    ])
  })

  it('saves a typed branch name as the default base on Enter, trimmed', async () => {
    host.settings = {
      defaults: { workspace: 'Worktree', base: NamedBase.make({ name: 'origin/main' }) },
      projects: {},
      worktreesFolder: null
    } satisfies WorkspaceSettings
    render(<WorkspaceDefaultsSection settingsAtom={atom()} />)
    const field = await screen.findByDisplayValue('origin/main')

    fireEvent.change(field, { target: { value: '  origin/develop ' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(saves('SetWorkspaceDefaults')).toEqual([
      { defaults: { workspace: 'Worktree', base: { _tag: 'NamedBase', name: 'origin/develop' } } }
    ])
  })

  it('puts back the saved branch name and saves nothing when the field is left empty', async () => {
    host.settings = {
      defaults: { workspace: 'Worktree', base: NamedBase.make({ name: 'origin/main' }) },
      projects: {},
      worktreesFolder: null
    } satisfies WorkspaceSettings
    render(<WorkspaceDefaultsSection settingsAtom={atom()} />)
    const field = await screen.findByDisplayValue('origin/main')

    fireEvent.change(field, { target: { value: '   ' } })
    fireEvent.blur(field)

    expect(saves('SetWorkspaceDefaults')).toEqual([])
    expect((field as HTMLInputElement).value).toBe('origin/main')
  })
})

describe('ProjectWorkspaceSection', () => {
  it("names dia's current default in the project's inherit option", async () => {
    render(<ProjectWorkspaceSection project={project(true)} settingsAtom={atom()} />)

    expect(await screen.findByRole('button', { name: 'dia default (Worktree)' })).toBeTruthy()
  })

  it("saves the project's Checkout override and keeps its base inherited", async () => {
    render(<ProjectWorkspaceSection project={project(true)} settingsAtom={atom()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Checkout' }))

    expect(saves('SetProjectWorkspaceOverride')).toEqual([
      { projectId: PROJECT, override: { workspace: 'Checkout', base: null } }
    ])
  })

  it('says when the saved branch is not in the project', async () => {
    host.settings = {
      defaults: { workspace: 'Worktree', base: RepositoryDefaultBase.make({}) },
      projects: { [PROJECT]: { workspace: null, base: NamedBase.make({ name: 'origin/gone' }) } },
      worktreesFolder: null
    } satisfies WorkspaceSettings
    render(<ProjectWorkspaceSection project={project(true)} settingsAtom={atom()} />)

    await waitFor(() =>
      expect(document.body.textContent).toContain('origin/gone is not in this project')
    )
  })

  it('renders nothing for a project that is not a git repository', () => {
    const { container } = render(
      <ProjectWorkspaceSection project={project(false)} settingsAtom={atom()} />
    )

    expect(container.textContent).toBe('')
  })
})
