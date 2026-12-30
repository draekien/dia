// @vitest-environment jsdom
import { ProjectId, type Workspace } from '@shared/domain/project'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../lib/renderer-registry.fake'
import { fillSlot, ThreadSlot } from '../lib/slots'
import { useTabOpenedFromNewAgent } from '../lib/tab-opened-from-new-agent'
import { NewThreadView, TabView, type View } from '../lib/view'
import { TabContent } from './tab-content'

const shown = vi.hoisted(() => ({
  view: undefined as View | undefined,
  workspace: undefined as Workspace | undefined
}))

vi.mock('../plugin-api', () => ({
  useView: () => shown.view,
  useWorkspace: () => shown.workspace
}))
vi.mock('./window-status', () => ({ WindowStatus: () => null }))

const PROJECT_ID = ProjectId.make('00000000-0000-4000-8000-000000000001')
const PANE = '00000000-0000-4000-8000-000000000101'
const DRAFT = '00000000-0000-4000-8000-0000000000d1'
const workspace: Workspace = {
  projects: [
    {
      project: {
        projectId: PROJECT_ID,
        directory: 'F:/Dev/dia',
        directoryKey: 'f:/dev/dia',
        displayName: 'dia',
        isGitRepo: true
      },
      tabs: []
    }
  ],
  visibleTab: null
}

const fillThread = (filler: ComponentType) =>
  startRendererRegistry({ chat: (ctx) => fillSlot(ctx, ThreadSlot, filler) })

function ChatStandIn() {
  return <p>{useTabOpenedFromNewAgent() ? 'chat, focus composer' : 'chat'}</p>
}

const show = (view: View) => {
  shown.view = view
  shown.workspace = workspace
  return <TabContent />
}

afterEach(cleanup)

describe('TabContent', () => {
  it("renders the thread slot's filler for a tab", async () => {
    await fillThread(ChatStandIn)

    render(show(TabView.make({ paneId: PANE })))

    expect(screen.getByText('chat')).toBeTruthy()
  })

  it('shows that no chat plugin is loaded for a tab while the thread slot is empty', async () => {
    await startRendererRegistry({})

    render(show(TabView.make({ paneId: PANE })))

    expect(screen.getByRole('heading', { name: 'No chat plugin is loaded' })).toBeTruthy()
  })

  it("renders the thread slot's filler for the new-thread page", async () => {
    await fillThread(ChatStandIn)

    render(show(NewThreadView.make({ draftId: DRAFT })))

    expect(screen.getByText('chat')).toBeTruthy()
  })

  it('shows that no chat plugin is loaded for the new-thread page while the thread slot is empty', async () => {
    await startRendererRegistry({})

    render(show(NewThreadView.make({ draftId: DRAFT })))

    expect(screen.getByRole('heading', { name: 'No chat plugin is loaded' })).toBeTruthy()
  })

  it("tells the thread slot's filler the tab was opened from the new-thread page", async () => {
    await fillThread(ChatStandIn)
    const { rerender } = render(show(NewThreadView.make({ draftId: DRAFT })))

    rerender(show(TabView.make({ paneId: PANE })))

    expect(screen.getByText('chat, focus composer')).toBeTruthy()
  })
})
