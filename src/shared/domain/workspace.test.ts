import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import type { PaneId } from './pane'
import { SessionId } from './pane'
import { AgentName, EMPTY_WORKSPACE, type Project, ProjectId, type Tab, Workspace } from './project'
import {
  addProject,
  addTab,
  addTabs,
  archiveTab,
  claimTab,
  deleteTab,
  moveProject,
  moveVisibleTabOff,
  recordSession,
  removeProject,
  renameTab,
  selectTab,
  tabOf,
  unarchiveTab,
  updateTabConfig,
  userProjects,
  withDefaultVisibleTab
} from './workspace'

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

const ok = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw new Error(`expected success, got ${String(result.failure)}`)
  return result.success
}

const failureTag = <A, E extends { readonly _tag: string }>(result: Result.Result<A, E>) =>
  Result.isFailure(result) ? result.failure._tag : 'success'

const order = (workspace: Workspace) => workspace.projects.map((entry) => entry.project.projectId)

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

describe('addProject', () => {
  it('appends a project to the end of the order', () => {
    const result = ok(addProject(workspaceOf([[1, []]]), project(2)))

    expect(order(result)).toEqual([projectId(1), projectId(2)])
  })

  it('refuses a directory another project already registered', () => {
    const other = { ...project(2), directoryKey: project(1).directoryKey }

    expect(failureTag(addProject(workspaceOf([[1, []]]), other))).toBe(
      'ProjectAlreadyRegisteredError'
    )
  })

  it('returns the workspace unchanged when the same project is registered again', () => {
    const workspace = workspaceOf([[1, [tab(1)]]])

    expect(ok(addProject(workspace, project(1)))).toBe(workspace)
  })

  it('adds the given tabs to the new project in their order', () => {
    const result = ok(addProject(workspaceOf([[1, []]]), project(2), [tab(3), tab(2)]))

    expect(result.projects[1]?.tabs.map((t) => t.config.paneId)).toEqual([paneId(3), paneId(2)])
  })

  it('leaves out a tab whose session another tab holds', () => {
    const held = { ...tab(1), sessionId: SessionId.make('s-held') }
    const duplicate = { ...tab(2), sessionId: SessionId.make('s-held') }
    const free = { ...tab(3), sessionId: SessionId.make('s-free') }

    const result = ok(addProject(workspaceOf([[1, [held]]]), project(2), [duplicate, free]))

    expect(result.projects[1]?.tabs.map((t) => t.config.paneId)).toEqual([paneId(3)])
  })

  it('keeps the visible tab when it adds tabs', () => {
    const result = ok(addProject(workspaceOf([[1, [tab(1)]]], paneId(1)), project(2), [tab(2)]))

    expect(result.visibleTab).toBe(paneId(1))
  })
})

describe('moveProject', () => {
  const three = workspaceOf([
    [1, []],
    [2, []],
    [3, []]
  ])

  it('moves a project forward to the given index', () => {
    expect(order(ok(moveProject(three, projectId(1), 2)))).toEqual([
      projectId(2),
      projectId(3),
      projectId(1)
    ])
  })

  it('moves a project back to the given index', () => {
    expect(order(ok(moveProject(three, projectId(3), 0)))).toEqual([
      projectId(3),
      projectId(1),
      projectId(2)
    ])
  })

  it('moves a project to the last place when the index is past the end', () => {
    expect(order(ok(moveProject(three, projectId(1), 7)))).toEqual([
      projectId(2),
      projectId(3),
      projectId(1)
    ])
  })

  it('moves a project to the first place when the index is negative', () => {
    expect(order(ok(moveProject(three, projectId(2), -1)))).toEqual([
      projectId(2),
      projectId(1),
      projectId(3)
    ])
  })

  it('fails for a project that is not registered', () => {
    expect(failureTag(moveProject(three, projectId(9), 0))).toBe('ProjectNotFoundError')
  })
})

describe('removeProject', () => {
  it('drops the project and its tabs', () => {
    const result = ok(
      removeProject(
        workspaceOf(
          [
            [1, [tab(1)]],
            [2, [tab(2)]]
          ],
          paneId(2)
        ),
        projectId(1)
      )
    )

    expect(result).toEqual(workspaceOf([[2, [tab(2)]]], paneId(2)))
  })

  it('shows the first non-archived tab of the next project when the removed project held the visible tab', () => {
    const workspace = workspaceOf(
      [
        [1, [tab(1)]],
        [2, [tab(2, true), tab(3)]],
        [3, [tab(4)]]
      ],
      paneId(1)
    )

    expect(ok(removeProject(workspace, projectId(1))).visibleTab).toEqual(paneId(3))
  })

  it('shows the first tab of the previous project when the next project has no tab to show', () => {
    const workspace = workspaceOf(
      [
        [1, [tab(1)]],
        [2, [tab(2)]],
        [3, [tab(3, true)]]
      ],
      paneId(2)
    )

    expect(ok(removeProject(workspace, projectId(2))).visibleTab).toEqual(paneId(1))
  })

  it('shows no tab when no neighbouring project has a tab to show', () => {
    const workspace = workspaceOf([[1, [tab(1)]]], paneId(1))

    expect(ok(removeProject(workspace, projectId(1))).visibleTab).toEqual(null)
  })

  it('keeps the visible tab when it is in another project', () => {
    const workspace = workspaceOf(
      [
        [1, [tab(1)]],
        [2, [tab(2)]],
        [3, [tab(3)]]
      ],
      paneId(3)
    )

    expect(ok(removeProject(workspace, projectId(1))).visibleTab).toEqual(paneId(3))
  })

  it('fails for a project that is not registered', () => {
    expect(failureTag(removeProject(EMPTY_WORKSPACE, projectId(1)))).toBe('ProjectNotFoundError')
  })
})

describe('moveVisibleTabOff', () => {
  it('keeps the project while moving the visible tab off it', () => {
    const workspace = workspaceOf(
      [
        [1, [tab(1)]],
        [2, [tab(2)]]
      ],
      paneId(1)
    )

    expect(ok(moveVisibleTabOff(workspace, projectId(1)))).toEqual(
      workspaceOf(
        [
          [1, [tab(1)]],
          [2, [tab(2)]]
        ],
        paneId(2)
      )
    )
  })
})

describe('addTab', () => {
  it('appends the tab to its project and makes it visible', () => {
    const result = ok(addTab(workspaceOf([[1, [tab(1)]]], paneId(1)), projectId(1), tab(2)))

    expect(result).toEqual(workspaceOf([[1, [tab(1), tab(2)]]], paneId(2)))
  })

  it('adds nothing when the pane id already has a tab, and makes that tab visible', () => {
    const result = ok(addTab(workspaceOf([[1, [tab(1), tab(2)]]], paneId(1)), projectId(1), tab(2)))

    expect(result).toEqual(workspaceOf([[1, [tab(1), tab(2)]]], paneId(2)))
  })

  it('fails for a project that is not registered', () => {
    expect(failureTag(addTab(EMPTY_WORKSPACE, projectId(1), tab(1)))).toBe('ProjectNotFoundError')
  })
})

describe('addTabs', () => {
  const withSession = (n: number, session: string): Tab => ({
    ...tab(n),
    sessionId: SessionId.make(session)
  })

  it('appends the tabs in their order and leaves the visible tab', () => {
    const result = ok(
      addTabs(workspaceOf([[1, [tab(1)]]], paneId(1)), projectId(1), [
        withSession(3, 's-3'),
        withSession(2, 's-2')
      ])
    )

    expect(result).toEqual(
      workspaceOf([[1, [tab(1), withSession(3, 's-3'), withSession(2, 's-2')]]], paneId(1))
    )
  })

  it('leaves out a tab whose session a tab of another project holds', () => {
    const workspace = workspaceOf([
      [1, []],
      [2, [withSession(1, 's-1')]]
    ])

    const result = ok(
      addTabs(workspace, projectId(1), [withSession(2, 's-1'), withSession(3, 's-3')])
    )

    expect(result.projects[0].tabs).toEqual([withSession(3, 's-3')])
  })

  it('leaves out a later tab with the same session as an earlier one', () => {
    const result = ok(
      addTabs(workspaceOf([[1, []]]), projectId(1), [withSession(2, 's-1'), withSession(3, 's-1')])
    )

    expect(result.projects[0].tabs).toEqual([withSession(2, 's-1')])
  })

  it('returns the same workspace when it adds no tab', () => {
    const workspace = workspaceOf([[1, [withSession(1, 's-1')]]])

    expect(ok(addTabs(workspace, projectId(1), [withSession(1, 's-1')]))).toBe(workspace)
  })

  it('fails for a project that is not registered', () => {
    expect(failureTag(addTabs(EMPTY_WORKSPACE, projectId(1), [tab(1)]))).toBe(
      'ProjectNotFoundError'
    )
  })
})

describe('selectTab', () => {
  const workspace = workspaceOf([[1, [tab(1), tab(2, true)]]], paneId(1))

  it('shows no tab when given none', () => {
    expect(ok(selectTab(workspace, null)).visibleTab).toEqual(null)
  })

  it('shows an archived tab', () => {
    expect(ok(selectTab(workspace, paneId(2))).visibleTab).toEqual(paneId(2))
  })

  it('fails for a pane id no tab has', () => {
    expect(failureTag(selectTab(workspace, paneId(9)))).toBe('TabNotFoundError')
  })
})

describe('archiveTab', () => {
  const worktree = { path: 'F:\\wt\\heron', branch: 'dia/heron', sourceRepo: 'F:\\Dev\\repo1' }
  const worktreeTab: Tab = {
    ...tab(1),
    config: { ...tab(1).config, cwd: worktree.path, worktree }
  }

  it('marks the tab archived and keeps its worktree, cwd and session', () => {
    const session = { ...worktreeTab, sessionId: SessionId.make('s-1') }
    const result = ok(archiveTab(workspaceOf([[1, [session, tab(2)]]], paneId(2)), paneId(1)))

    expect(result.projects[0].tabs[0]).toEqual({
      name: session.name,
      config: { ...tab(1).config, cwd: worktree.path, worktree },
      sessionId: session.sessionId,
      archived: true
    })
  })

  it('keeps the archived tab visible when it was visible', () => {
    expect(
      ok(archiveTab(workspaceOf([[1, [worktreeTab, tab(2)]]], paneId(1)), paneId(1))).visibleTab
    ).toEqual(paneId(1))
  })

  it('fails for a pane id no tab has', () => {
    expect(failureTag(archiveTab(workspaceOf([[1, [tab(1)]]]), paneId(9)))).toBe('TabNotFoundError')
  })
})

describe('unarchiveTab', () => {
  const archived: Tab = { ...tab(1), archived: true }

  it('marks the tab not archived and keeps the visible tab', () => {
    const result = ok(unarchiveTab(workspaceOf([[1, [archived, tab(2)]]], paneId(2)), paneId(1)))

    expect(result).toEqual(workspaceOf([[1, [tab(1), tab(2)]]], paneId(2)))
  })

  it('fails for a pane id no tab has', () => {
    expect(failureTag(unarchiveTab(workspaceOf([[1, [archived]]]), paneId(9)))).toBe(
      'TabNotFoundError'
    )
  })
})

describe('deleteTab', () => {
  it('drops only the named tab and keeps the visible tab when it is another', () => {
    const result = ok(deleteTab(workspaceOf([[1, [tab(1), tab(2)]]], paneId(1)), paneId(2)))

    expect(result).toEqual(workspaceOf([[1, [tab(1)]]], paneId(1)))
  })

  it('shows the first non-archived tab of the same project when the visible tab is deleted', () => {
    const result = ok(
      deleteTab(
        workspaceOf(
          [
            [1, [tab(1)]],
            [2, [tab(2), tab(3, true), tab(4)]]
          ],
          paneId(2)
        ),
        paneId(2)
      )
    )

    expect(result.visibleTab).toEqual(paneId(4))
  })

  it('shows a tab of another project when its own project has no other non-archived tab', () => {
    const result = ok(
      deleteTab(
        workspaceOf(
          [
            [1, [tab(1, true)]],
            [2, [tab(2), tab(3, true)]],
            [3, [tab(4)]]
          ],
          paneId(2)
        ),
        paneId(2)
      )
    )

    expect(result.visibleTab).toEqual(paneId(4))
  })

  it('shows no tab when no non-archived tab is left', () => {
    const result = ok(deleteTab(workspaceOf([[1, [tab(1), tab(2, true)]]], paneId(1)), paneId(1)))

    expect(result.visibleTab).toEqual(null)
  })

  it('fails for a pane id no tab has', () => {
    expect(failureTag(deleteTab(workspaceOf([[1, [tab(1)]]]), paneId(9)))).toBe('TabNotFoundError')
  })
})

describe('tab updates', () => {
  const workspace = workspaceOf([[1, [tab(1), tab(2)]]])

  it('renames only the named tab', () => {
    const result = ok(renameTab(workspace, paneId(2), AgentName.make('heron')))

    expect(result.projects[0].tabs.map((t) => t.name)).toEqual(['agent-1', 'heron'])
  })

  it('records the session id on the named tab', () => {
    const result = ok(recordSession(workspace, paneId(1), Option.some(SessionId.make('session-1'))))

    expect(result.projects[0].tabs[0].sessionId).toBe('session-1')
  })

  it('removes the session id from the named tab when given none', () => {
    const recorded = ok(
      recordSession(workspace, paneId(1), Option.some(SessionId.make('session-1')))
    )

    const result = ok(recordSession(recorded, paneId(1), Option.none()))

    expect('sessionId' in result.projects[0].tabs[0]).toBe(false)
    expect(result.projects[0].tabs[1]).toEqual(recorded.projects[0].tabs[1])
  })

  it('updates config fields but never the pane id', () => {
    const result = ok(
      updateTabConfig(workspace, paneId(1), { thinkingLevel: 'high', paneId: paneId(5) } as never)
    )

    expect(result.projects[0].tabs[0].config).toMatchObject({
      paneId: paneId(1),
      thinkingLevel: 'high'
    })
  })

  it('fails to rename a pane id no tab has', () => {
    expect(failureTag(renameTab(workspace, paneId(9), AgentName.make('heron')))).toBe(
      'TabNotFoundError'
    )
  })

  it('finds the tab and the project that holds it', () => {
    expect(ok(tabOf(workspace, paneId(2)))).toEqual({ project: project(1), tab: tab(2) })
  })
})

describe('withDefaultVisibleTab', () => {
  it('shows the first non-archived tab when no tab is visible', () => {
    const workspace = workspaceOf([
      [1, [tab(1, true)]],
      [2, [tab(2)]]
    ])

    expect(withDefaultVisibleTab(workspace).visibleTab).toEqual(paneId(2))
  })

  it('keeps an already visible tab', () => {
    const workspace = workspaceOf([[1, [tab(1), tab(2)]]], paneId(2))

    expect(withDefaultVisibleTab(workspace)).toBe(workspace)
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

describe('claimTab', () => {
  const tabClaim = { plugin: 'sample-plugin', ownsProject: false }
  const projectClaim = { plugin: 'sample-plugin', ownsProject: true }
  const renamed = AgentName.make('Assistant')

  it('gives an unowned tab the owner and the name', () => {
    const claimed = claimTab(workspaceOf([[1, [tab(1), tab(2)]]]), paneId(1), tabClaim, renamed)

    expect(claimed.projects[0]?.tabs.map((t) => [t.owner, t.name])).toEqual([
      ['sample-plugin', 'Assistant'],
      [undefined, 'agent-2']
    ])
  })

  it('leaves the project unowned when the owner does not own the project', () => {
    const claimed = claimTab(workspaceOf([[1, [tab(1)]]]), paneId(1), tabClaim, renamed)

    expect(claimed.projects[0]?.project.owner).toBeUndefined()
  })

  it('gives the project to the owner when the owner owns the project', () => {
    const claimed = claimTab(workspaceOf([[1, [tab(1)]]]), paneId(1), projectClaim, renamed)

    expect(claimed.projects[0]?.project.owner).toBe('sample-plugin')
  })

  it("keeps an owned tab's owner and name", () => {
    const owned: Tab = { ...tab(1), owner: 'dia-schedules' }
    const workspace = workspaceOf([[1, [owned]]])

    expect(claimTab(workspace, paneId(1), tabClaim, renamed)).toBe(workspace)
  })

  it('returns the workspace unchanged when no tab has the pane id', () => {
    const workspace = workspaceOf([[1, [tab(1)]]])

    expect(claimTab(workspace, paneId(9), tabClaim, renamed)).toBe(workspace)
  })
})
