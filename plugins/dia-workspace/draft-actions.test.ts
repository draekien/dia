// @vitest-environment jsdom

import { atomRegistry } from '@dia/renderer-plugin'
import { AgentName, ProjectId, type Workspace } from '@shared/domain/project'
import { Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDraft, PluginThreadTarget, ProjectTarget } from './drafts'
import { stubHost } from './host.fake'
import { createWorkspaceUi } from './ui.fake'

const PROJECT_A = ProjectId.make('00000000-0000-4000-8000-000000000001')
const PROJECT_B = ProjectId.make('00000000-0000-4000-8000-000000000002')
const PANE_B = '00000000-0000-4000-8000-00000000000b'
const ASSISTANT = PluginThreadTarget.make({ plugin: 'sample-plugin', id: 'assistant' })

const project = (projectId: ProjectId, directory: string) => ({
  projectId,
  directory,
  directoryKey: directory,
  displayName: directory.slice(1),
  isGitRepo: true
})

const workspace = (visibleTab: string | null): Workspace => ({
  projects: [
    { project: project(PROJECT_A, '/alpha'), tabs: [] },
    {
      project: project(PROJECT_B, '/beta'),
      tabs: [
        {
          name: AgentName.make('heron'),
          config: {
            paneId: PANE_B,
            cwd: '/beta',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: false
        }
      ]
    }
  ],
  visibleTab
})

let host: ReturnType<typeof stubHost>
let atoms: ReturnType<typeof createWorkspaceUi>['atoms']
let actions: ReturnType<typeof createWorkspaceUi>['ui']['actions']

const showWorkspace = (value: Workspace) => atomRegistry.set(atoms.workspace, value)

const openDraftId = () =>
  Option.getOrNull(Option.map(atomRegistry.get(atoms.newThreadForm), (form) => form.draftId))

const load = () => {
  const created = createWorkspaceUi()
  atoms = created.atoms
  actions = created.ui.actions
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  host = stubHost()
  load()
})

afterEach(() => {
  atomRegistry.reset()
})

describe('defaultThreadTarget', () => {
  it("is the visible tab's project", async () => {
    showWorkspace(workspace(PANE_B))
    atomRegistry.set(atoms.lastTarget, ASSISTANT)

    expect(actions.defaultThreadTarget()).toEqual(ProjectTarget.make({ projectId: PROJECT_B }))
  })

  it('is the last sent target when no tab is visible', () => {
    showWorkspace(workspace(null))
    atomRegistry.set(atoms.lastTarget, ASSISTANT)

    expect(actions.defaultThreadTarget()).toEqual(ASSISTANT)
  })

  it('is the first project when no tab is visible and nothing was sent', () => {
    showWorkspace(workspace(null))

    expect(actions.defaultThreadTarget()).toEqual(ProjectTarget.make({ projectId: PROJECT_A }))
  })
})

describe('newThread', () => {
  it('saves an empty draft for the target and opens its page', async () => {
    showWorkspace(workspace(PANE_B))

    actions.newThread(ProjectTarget.make({ projectId: PROJECT_A }))

    const drafts = atomRegistry.get(atoms.drafts)
    expect(drafts.map((draft) => [draft.target, draft.text])).toEqual([
      [ProjectTarget.make({ projectId: PROJECT_A }), '']
    ])
    expect(openDraftId()).toBe(drafts[0]?.draftId)
    await vi.waitFor(() => expect(host.selected()).toContain(null))
  })

  it("reuses the target's draft that has no text instead of saving another", async () => {
    showWorkspace(workspace(null))
    actions.newThread(ASSISTANT)
    const first = openDraftId()

    actions.newThread(ASSISTANT)

    expect(atomRegistry.get(atoms.drafts)).toHaveLength(1)
    expect(openDraftId()).toBe(first)
  })

  it('saves a new draft when the target only has a draft with text', () => {
    showWorkspace(workspace(null))
    actions.newThread(ASSISTANT)
    const [written] = atomRegistry.get(atoms.drafts)
    if (written !== undefined) actions.saveDraft({ ...written, text: 'Plan the release' })

    actions.newThread(ASSISTANT)

    expect(atomRegistry.get(atoms.drafts).map((draft) => draft.text)).toEqual([
      'Plan the release',
      ''
    ])
  })
})

describe('drafts across a restart', () => {
  it('reads saved drafts back from storage', () => {
    const draft = { ...emptyDraft('00000000-0000-4000-8000-0000000000d1', ASSISTANT), text: 'hi' }
    actions.saveDraft(draft)
    atomRegistry.reset()
    load()

    expect(atomRegistry.get(atoms.drafts)).toEqual([draft])
  })

  it('reads no drafts from unreadable storage', () => {
    localStorage.setItem('dia.drafts', '{not json')

    expect(atomRegistry.get(atoms.drafts)).toEqual([])
  })
})

describe('discardDraft', () => {
  it('deletes the draft and returns to the tab its page opened over', async () => {
    showWorkspace(workspace(PANE_B))
    actions.newThread(ASSISTANT)
    const draftId = openDraftId()

    if (draftId !== null) actions.discardDraft(draftId)

    expect(atomRegistry.get(atoms.drafts)).toEqual([])
    expect(openDraftId()).toBeNull()
    await vi.waitFor(() => expect(host.selected().at(-1)).toBe(PANE_B))
  })
})

describe('completeDraft', () => {
  it('deletes the draft and remembers its target as the last one sent', () => {
    const draft = emptyDraft('00000000-0000-4000-8000-0000000000d1', ASSISTANT)
    actions.saveDraft(draft)

    actions.completeDraft(draft.draftId, ASSISTANT)

    expect(atomRegistry.get(atoms.drafts)).toEqual([])
    expect(atomRegistry.get(atoms.lastTarget)).toEqual(ASSISTANT)
  })
})
