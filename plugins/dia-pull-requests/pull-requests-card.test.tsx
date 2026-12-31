// @vitest-environment jsdom

import type { ListEntryKey } from '@dia/plugin'
import {
  atomRegistry,
  DropdownMenu,
  DropdownMenuContent,
  TooltipProvider
} from '@dia/renderer-plugin'
import { RightPanelKey } from '@dia-plugin/dia-chat/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { RegistryContext } from '@effect/atom-react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import type { PullRequestAtoms } from './atoms'
import { PullRequestPanel } from './pull-request-panel'
import {
  failedPullRequest,
  fakeAtoms,
  prUrl,
  readingPullRequest,
  readPullRequest
} from './pull-requests.fake'
import { PullRequestActions, PullRequestsRow } from './pull-requests-card'

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterAll(() => vi.unstubAllGlobals())

afterEach(cleanup)

const PANEL = { plugin: 'dia-pull-requests', id: 'pull-request' }

const opened: Array<{ readonly paneId: PaneId; readonly panel: ListEntryKey }> = []

beforeEach(async () => {
  opened.length = 0
  await startRendererRegistry({
    'dia-chat': (ctx) =>
      ctx.provide(RightPanelKey, { open: (paneId, panel) => opened.push({ paneId, panel }) })
  })
})

const showTab = (runId: string, atoms: PullRequestAtoms) =>
  render(
    <RegistryContext.Provider value={atomRegistry}>
      <TooltipProvider>
        <PullRequestsRow runId={runId} atoms={atoms} panel={PANEL} />
        <PullRequestPanel runId={runId} atoms={atoms} />
      </TooltipProvider>
    </RegistryContext.Provider>
  )

const twoLinked = () =>
  fakeAtoms([
    readPullRequest(1, { title: 'First change' }),
    readPullRequest(2, { title: 'Second change' })
  ])

const row = (name: string) =>
  screen.findByRole('link', { name: `Show ${name} in the Pull request panel` })

describe('PullRequestsRow', () => {
  it('opens the Pull request panel on the clicked pull request', async () => {
    showTab('run-click', twoLinked())

    fireEvent.click(await row('#2 Second change'))

    expect(opened).toEqual([{ paneId: 'run-click', panel: PANEL }])
    expect(screen.getByRole('heading', { name: 'Second change' })).toBeTruthy()
  })

  it.each([
    { key: 'Ctrl', modifier: { ctrlKey: true } },
    { key: '⌘', modifier: { metaKey: true } }
  ])('leaves a $key+click to the link, which opens the browser', async ({ modifier }) => {
    showTab(`run-${Object.keys(modifier)[0]}`, twoLinked())
    const link = await row('#2 Second change')

    const notPrevented = fireEvent.click(link, modifier)

    expect(notPrevented).toBe(true)
    expect(link.getAttribute('href')).toBe('https://github.com/draekien/dia/pull/2')
    expect(opened).toEqual([])
  })

  it('leaves every click to the link while no plugin provides the right panel', async () => {
    await startRendererRegistry({})
    showTab('run-no-panel', twoLinked())
    const link = await screen.findByRole('link', { name: 'Open #2 Second change in the browser' })

    const notPrevented = fireEvent.click(link)

    expect(notPrevented).toBe(true)
    expect(link.getAttribute('href')).toBe('https://github.com/draekien/dia/pull/2')
  })

  it('labels each linked pull request line with its number', async () => {
    showTab('run-labels', twoLinked())
    await row('#1 First change')

    expect(screen.getAllByRole('term').map((label) => label.textContent)).toEqual(['#1', '#2'])
  })

  it('renders nothing once the run is known to have no linked pull request', async () => {
    render(
      <RegistryContext.Provider value={atomRegistry}>
        <TooltipProvider>
          <div data-testid="empty-row">
            <PullRequestsRow runId="run-empty" atoms={fakeAtoms([])} panel={PANEL} />
          </div>
          <PullRequestsRow runId="run-linked" atoms={twoLinked()} panel={PANEL} />
        </TooltipProvider>
      </RegistryContext.Provider>
    )

    await row('#1 First change')

    expect(screen.getByTestId('empty-row').childNodes).toHaveLength(0)
  })
})

describe('PullRequestActions', () => {
  const showActions = (atoms: PullRequestAtoms) => {
    const confirm = vi.fn()
    render(
      <RegistryContext.Provider value={atomRegistry}>
        <DropdownMenu open>
          <DropdownMenuContent>
            <PullRequestActions runId="run-actions" atoms={atoms} confirm={confirm} />
          </DropdownMenuContent>
        </DropdownMenu>
      </RegistryContext.Provider>
    )
    return confirm
  }

  const item = (name: string) => screen.findByRole('menuitem', { name })

  const disabled = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true'

  const everyState = [
    readPullRequest(1, { state: 'merged' }),
    readPullRequest(2, { state: 'open' }),
    readPullRequest(3, { state: 'draft' }),
    readPullRequest(4, { state: 'closed' }),
    readingPullRequest(5),
    failedPullRequest(6, 'gh is not logged in'),
    readPullRequest(7, { state: 'merged' })
  ]

  it('unlinks the merged pull requests only, without asking', async () => {
    const unlink = vi.fn(() => Promise.resolve())
    const confirm = showActions(fakeAtoms(everyState, { unlink }))
    await vi.waitFor(async () => expect(disabled(await item('Unlink merged'))).toBe(false))

    fireEvent.click(await item('Unlink merged'))

    expect(unlink.mock.calls).toEqual([['run-actions', [prUrl(1), prUrl(7)]]])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('offers no merged unlink while nothing is known to be merged', async () => {
    showActions(fakeAtoms(everyState.slice(1, 6)))
    await vi.waitFor(async () => expect(disabled(await item('Unlink all'))).toBe(false))

    expect(disabled(await item('Unlink merged'))).toBe(true)
  })

  it('asks before unlinking all, and unlinks every listed link once accepted', async () => {
    const unlink = vi.fn(() => Promise.resolve())
    const confirm = showActions(fakeAtoms(everyState, { unlink }))
    await vi.waitFor(async () => expect(disabled(await item('Unlink all'))).toBe(false))

    fireEvent.click(await item('Unlink all'))

    expect(unlink).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledWith({
      title: 'Unlink 7 pull requests?',
      description: 'Nothing changes on GitHub. To link one again, ask the agent.',
      confirmLabel: 'Unlink all',
      onConfirm: expect.any(Function)
    })
    confirm.mock.calls[0]?.[0].onConfirm()
    expect(unlink.mock.calls).toEqual([['run-actions', [1, 2, 3, 4, 5, 6, 7].map(prUrl)]])
  })

  it('asks about a single link in the singular', async () => {
    const confirm = showActions(fakeAtoms([readPullRequest(1)]))
    await vi.waitFor(async () => expect(disabled(await item('Unlink all'))).toBe(false))

    fireEvent.click(await item('Unlink all'))

    expect(confirm.mock.calls[0]?.[0].title).toBe('Unlink 1 pull request?')
  })

  it('offers neither unlink while the run has no link', async () => {
    showActions(fakeAtoms([]))

    expect(disabled(await item('Unlink all'))).toBe(true)
    expect(disabled(await item('Unlink merged'))).toBe(true)
  })
})
