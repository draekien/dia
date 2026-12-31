import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import type { PaneId } from './pane'
import { AgentName, type Project, ProjectId, type Tab, Workspace } from './project'
import { userProjects } from './workspace'

const projectId = (n: number) => ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`)
const paneId = (n: number): PaneId => `10000000-0000-4000-8000-00000000000${n}`

const project = (n: number): Project => ({
  projectId: projectId(n),
  directory: `F:\\Dev\\repo${n}`,
  directoryKey: `f:\\dev\\repo${n}`,
  displayName: `repo${n}`,
  isGitRepo: true
})

const tab = (n: number, archived = false): Tab => ({
  name: AgentName.make(`agent-${n}`),
  config: {
    paneId: paneId(n),
    cwd: 'F:\\Dev',
    model: 'claude-sonnet-5-5',
    backend: 'dia-claude-code',
    thinkingLevel: 'adaptive',
    permissionMode: 'default'
  },
  archived
})

const workspaceOf = (
  entries: ReadonlyArray<readonly [number, ReadonlyArray<Tab>]>,
  visible: PaneId | null = null
): Workspace => ({
  projects: entries.map(([n, tabs]) => ({ project: project(n), tabs })),
  visibleTab: visible
})

describe('Workspace schema', () => {
  it('round-trips projects, tabs, order and the visible tab through encode and decode', () => {
    const workspace = workspaceOf(
      [
        [2, [tab(1)]],
        [1, [tab(2), tab(3, true)]]
      ],
      paneId(2)
    )

    const decoded = Schema.decodeUnknownSync(Workspace)(Schema.encodeSync(Workspace)(workspace))

    expect(decoded).toEqual(workspace)
  })

  it('rejects two projects with the same directory key', () => {
    const encoded = Schema.encodeSync(Workspace)(
      workspaceOf([
        [1, []],
        [2, []]
      ])
    )
    const second = encoded.projects[1]
    const clash = {
      ...encoded,
      projects: [
        encoded.projects[0],
        { ...second, project: { ...second.project, directoryKey: project(1).directoryKey } }
      ]
    }

    expect(Result.isFailure(Schema.decodeUnknownResult(Workspace)(clash))).toBe(true)
  })

  it('rejects two tabs with the same pane id', () => {
    const encoded = Schema.encodeSync(Workspace)(
      workspaceOf([
        [1, [tab(1)]],
        [2, [tab(2)]]
      ])
    )
    const clash = {
      ...encoded,
      projects: [encoded.projects[0], { ...encoded.projects[1], tabs: encoded.projects[0].tabs }]
    }

    expect(Result.isFailure(Schema.decodeUnknownResult(Workspace)(clash))).toBe(true)
  })

  it('rejects a visible tab that no tab has', () => {
    const encoded = Schema.encodeSync(Workspace)(workspaceOf([[1, [tab(1)]]]))

    expect(
      Result.isFailure(Schema.decodeUnknownResult(Workspace)({ ...encoded, visibleTab: paneId(9) }))
    ).toBe(true)
  })

  it('accepts an archived visible tab, which shows read-only', () => {
    const encoded = Schema.encodeSync(Workspace)(workspaceOf([[1, [tab(1, true)]]]))

    expect(
      Result.isSuccess(Schema.decodeUnknownResult(Workspace)({ ...encoded, visibleTab: paneId(1) }))
    ).toBe(true)
  })
})

describe('AgentName', () => {
  it.each([
    ['an empty name', ''],
    ['a name with a leading space', ' otter'],
    ['a name of 65 characters', 'a'.repeat(65)]
  ])('rejects %s', (_, input) => {
    expect(Result.isFailure(Schema.decodeUnknownResult(AgentName)(input))).toBe(true)
  })

  it('accepts a name of 64 characters', () => {
    expect(Result.isSuccess(Schema.decodeUnknownResult(AgentName)('a'.repeat(64)))).toBe(true)
  })
})

describe('userProjects', () => {
  it('keeps the projects no plugin owns, in workspace order', () => {
    const workspace = workspaceOf([
      [1, []],
      [2, []],
      [3, []]
    ])
    const owned: Workspace = {
      ...workspace,
      projects: workspace.projects.map((entry, index) =>
        index === 1 ? { ...entry, project: { ...entry.project, owner: 'sample-plugin' } } : entry
      )
    }

    expect(userProjects(owned).map((entry) => entry.project.displayName)).toEqual([
      'repo1',
      'repo3'
    ])
  })
})
