// @vitest-environment jsdom
import { fillSlot, type View } from '@dia/renderer-plugin'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { ProjectId } from '@shared/domain/project'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { NewThreadView, TabView } from '../../src/renderer/src/lib/view'
import { ThreadSlot } from './slots'
import { TabContent } from './tab-content'

const shown = vi.hoisted(() => ({
  view: undefined as View | undefined,
  workspace: undefined as Workspace | undefined
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  useView: () => shown.view,
  useWorkspace: () => shown.workspace
}))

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

const fillThread = (filler: ComponentType<{ readonly openedFromNewThread: boolean }>) =>
  startRendererRegistry({ chat: (ctx) => fillSlot(ctx, ThreadSlot, filler) })

function ChatStandIn({ openedFromNewThread }: { readonly openedFromNewThread: boolean }) {
  return <p>{openedFromNewThread ? 'chat, opened from new thread' : 'chat'}</p>
}

const show = (view: View) => {
  shown.view = view
  shown.workspace = workspace
  return <TabContent />
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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

    expect(screen.getByText('chat, opened from new thread')).toBeTruthy()
  })

  it('draws the thread the user opens after the filler threw on the new-thread page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await fillThread(() => {
      if (shown.view?._tag === 'NewThreadView') throw new Error('no composer')
      return <p>chat</p>
    })
    const { rerender } = render(show(NewThreadView.make({ draftId: DRAFT })))
    expect(screen.queryByText('chat')).toBeNull()

    rerender(show(TabView.make({ paneId: PANE })))

    expect(screen.getByText('chat')).toBeTruthy()
  })
})
