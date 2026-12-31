// @vitest-environment jsdom
// @effect-diagnostics newPromise:off globalTimers:off -- the test waits on the Promise-based window.dia bridge.
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { atomRegistry } from '@dia/renderer-plugin'
import { AgentName, ProjectId, type Workspace } from '@shared/domain/project'
import { Effect, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { WorkspaceSnapshot, WorkspaceUpdate, WorkspaceUpdated } from './calls'
import { emptyDraft, PluginThreadTarget, ProjectTarget } from './drafts'
import renderer from './renderer'
import { type WorkspaceUi, WorkspaceUiKey } from './ui'

const PROJECT = ProjectId.make('00000000-0000-4000-8000-000000000001')
const PANE = '00000000-0000-4000-8000-00000000000b'
const DRAFT = '00000000-0000-4000-8000-0000000000d1'
const ASSISTANT = PluginThreadTarget.make({ plugin: 'sample-plugin', id: 'assistant' })
const PAGE = { plugin: 'example', id: 'greeting' }

const workspace = (visibleTab: string | null): Workspace => ({
  projects: [
    {
      project: {
        projectId: PROJECT,
        directory: '/beta',
        directoryKey: '/beta',
        displayName: 'beta',
        isGitRepo: true
      },
      tabs: [
        {
          name: AgentName.make('heron'),
          config: {
            paneId: PANE,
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

const encodeUpdate = Schema.encodeSync(Schema.toCodecJson(WorkspaceUpdate))
const snapshot = (value: Workspace) => WorkspaceSnapshot.make({ workspace: value })
const updated = (value: Workspace) => WorkspaceUpdated.make({ workspace: value })

const stubHost = () => {
  const followers = new Map<string, (value: unknown) => void>()
  const selected: Array<unknown> = []
  const sent: Array<[string, unknown]> = []
  Object.assign(window, {
    dia: {
      plugins: {
        subscribe: (
          _plugin: string,
          tag: string,
          _payload: unknown,
          onValue: (value: unknown) => void
        ) => {
          followers.set(tag, onValue)
          return () => followers.delete(tag)
        },
        callWhenServed: async (_plugin: string, tag: string, payload: { paneId: unknown }) => {
          if (tag === 'SelectTab') selected.push(payload.paneId)
          sent.push([tag, payload])
          return { _tag: 'Success', value: tag === 'GetProjectsFolder' ? 'F:/Dev' : null }
        },
        onStatusChanged: () => () => {}
      }
    }
  })
  const push = async (update: WorkspaceUpdate) => {
    await vi.waitFor(() => expect(followers.has('FollowWorkspace')).toBe(true))
    followers.get('FollowWorkspace')?.(encodeUpdate(update))
  }
  return { selected, sent, push }
}

const load = async (): Promise<WorkspaceUi> => {
  let provided: WorkspaceUi | undefined
  const consumer: PluginSetup<PluginServices> = (ctx) =>
    ctx.whenProvided([WorkspaceUiKey], (services) =>
      Effect.sync(() => {
        provided = services.workspaceUi
      })
    )
  await startRendererRegistry({ 'dia-workspace': renderer, consumer })
  return vi.waitFor(() => {
    if (provided === undefined) throw new Error('not provided yet')
    return provided
  })
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

let host: ReturnType<typeof stubHost>

beforeEach(() => {
  host = stubHost()
})

afterEach(async () => {
  await startRendererRegistry({})
  atomRegistry.reset()
  localStorage.clear()
  sessionStorage.clear()
})

describe('the workspace plugin in the renderer', () => {
  it('selects the visible tab on every snapshot, and not on a later change', async () => {
    await load()

    await host.push(snapshot(workspace(PANE)))
    await host.push(updated(workspace(PANE)))
    await host.push(snapshot(workspace(PANE)))
    await vi.waitFor(() => expect(host.selected.length).toBeGreaterThan(1))
    await settled()

    expect(host.selected).toEqual([PANE, PANE])
  })

  it('completes a sent draft when the workspace gains the tab its Send created', async () => {
    const ui = await load()
    const target = ProjectTarget.make({ projectId: PROJECT })
    const unsent = { ...emptyDraft('00000000-0000-4000-8000-0000000000d2', ASSISTANT), text: 'hi' }
    ui.actions.saveDraft({ ...emptyDraft(DRAFT, target), sentAs: PANE })
    ui.actions.saveDraft(unsent)

    await host.push(snapshot(workspace(PANE)))

    await vi.waitFor(() => expect(atomRegistry.get(ui.drafts)).toEqual([unsent]))
    expect(ui.actions.defaultThreadTarget()).toEqual(target)
  })

  it('keeps a sent draft while the workspace has no tab for it', async () => {
    const ui = await load()
    const draft = {
      ...emptyDraft(DRAFT, ASSISTANT),
      sentAs: '00000000-0000-4000-8000-0000000000ff'
    }
    ui.actions.saveDraft(draft)

    await host.push(snapshot(workspace(PANE)))

    await vi.waitFor(() => expect(atomRegistry.get(ui.workspace)?.visibleTab).toBe(PANE))
    expect(atomRegistry.get(ui.drafts)).toEqual([draft])
  })

  it('shows the new-thread page again after the plugin reloads', async () => {
    const before = await load()
    await host.push(snapshot(workspace(null)))
    before.actions.openDraft(DRAFT)

    const after = await load()
    await host.push(snapshot(workspace(null)))

    await vi.waitFor(() =>
      expect(atomRegistry.get(after.view)).toMatchObject({
        _tag: 'NewThreadView',
        draftId: DRAFT
      })
    )
  })

  it('shows the open page again after the plugin reloads', async () => {
    const before = await load()
    await host.push(snapshot(workspace(null)))
    before.actions.openPage(PAGE)

    const after = await load()
    await host.push(snapshot(workspace(null)))

    await vi.waitFor(() =>
      expect(atomRegistry.get(after.view)).toMatchObject({ _tag: 'PageView', ...PAGE })
    )
  })

  it('reads the stored projects folder, and stores or clears the one chosen', async () => {
    const ui = await load()
    await vi.waitFor(() => expect(atomRegistry.get(ui.projectsFolder)).toBe('F:/Dev'))

    ui.actions.setProjectsFolder('F:/Other')
    const chosen = atomRegistry.get(ui.projectsFolder)
    ui.actions.setProjectsFolder(null)

    expect([chosen, atomRegistry.get(ui.projectsFolder)]).toEqual(['F:/Other', null])
    await vi.waitFor(() =>
      expect(host.sent.filter(([tag]) => tag.endsWith('ProjectsFolder'))).toEqual([
        ['GetProjectsFolder', {}],
        ['SetProjectsFolder', { folder: 'F:/Other' }],
        ['ClearProjectsFolder', {}]
      ])
    )
  })
})
