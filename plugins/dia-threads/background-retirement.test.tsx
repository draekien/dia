// @vitest-environment jsdom
// @effect-diagnostics newPromise:off -- the test holds an archive or delete call open with a manually resolved Promise.

import { Toaster } from '@dia/renderer-plugin'
import type { PaneId } from '@shared/domain/pane'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { archiveAllInBackground, retireInBackground, useRetirement } from './background-retirement'

const PANE = '00000000-0000-4000-8000-000000000201' as PaneId
const TARGET = { paneId: PANE, name: 'brave-otter' }
const LOST_CONNECTION = "The connection to dia's background process was lost."

interface Pending {
  readonly resolve: (reason: string | null) => void
  readonly reject: () => void
}

const installBridge = () => {
  const pending: Array<Pending> = []
  const call = vi.fn(
    () =>
      new Promise<string | null>((resolve, reject) => {
        pending.push({ resolve, reject: () => reject(new Error('lost')) })
      })
  )
  Object.assign(window, { dia: { archiveTab: call, deleteTab: call } })
  const settle = async (outcome: string | null | 'reject') => {
    const next = pending.shift()
    if (next === undefined) throw new Error('no pending call')
    await act(async () => {
      if (outcome === 'reject') next.reject()
      else next.resolve(outcome)
    })
  }
  return { call, settle }
}

function Probe() {
  return <output aria-label="retirement">{useRetirement(PANE) ?? 'none'}</output>
}

const renderProbe = () =>
  render(
    <Toaster>
      <Probe />
    </Toaster>
  )

const retirementShown = () => screen.getByLabelText('retirement').textContent
const toastTitles = () => {
  const stack = screen.queryByRole('region', { name: 'Notifications' })
  return stack === null
    ? []
    : within(stack)
        .queryAllByRole('heading')
        .map((title) => title.textContent)
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('retireInBackground', () => {
  it('reports the retirement as running until the host finishes it', async () => {
    const bridge = installBridge()
    renderProbe()

    act(() => retireInBackground(TARGET, 'archive'))
    const whileRunning = retirementShown()
    await bridge.settle(null)

    expect([whileRunning, retirementShown(), toastTitles()]).toEqual(['archive', 'none', []])
  })

  it('archives through archiveTab and deletes through deleteTab with the target pane', async () => {
    const archiveTab = vi.fn(async () => null)
    const deleteTab = vi.fn(async () => null)
    Object.assign(window, { dia: { archiveTab, deleteTab } })

    await act(async () => retireInBackground(TARGET, 'delete'))

    expect([archiveTab.mock.calls, deleteTab.mock.calls]).toEqual([[], [[PANE]]])
  })

  it('ignores a second retirement of a pane that is already being retired', async () => {
    const bridge = installBridge()
    renderProbe()

    act(() => retireInBackground(TARGET, 'archive'))
    act(() => retireInBackground(TARGET, 'delete'))
    const calls = bridge.call.mock.calls.length
    await bridge.settle(null)

    expect(calls).toBe(1)
  })

  it('shows the host reason in an error toast and ends the retirement', async () => {
    const bridge = installBridge()
    renderProbe()

    act(() => retireInBackground(TARGET, 'archive'))
    await bridge.settle('The worktree directory is still on disk')

    await screen.findByText('Could not archive brave-otter')
    expect([
      screen.queryByText('The worktree directory is still on disk') !== null,
      screen.queryByRole('button', { name: 'Try again' }) !== null,
      retirementShown()
    ]).toEqual([true, true, 'none'])
  })

  it('names the lost connection when the call is rejected', async () => {
    const bridge = installBridge()
    renderProbe()

    act(() => retireInBackground(TARGET, 'delete'))
    await bridge.settle('reject')

    await screen.findByText('Could not delete brave-otter')
    expect(screen.queryByText(LOST_CONNECTION)).not.toBeNull()
  })

  it('starts the same retirement again from Try again and leaves one toast for the thread', async () => {
    const bridge = installBridge()
    renderProbe()
    act(() => retireInBackground(TARGET, 'archive'))
    await bridge.settle('Locked')
    await screen.findByRole('button', { name: 'Try again' })

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    const whileRetrying = retirementShown()
    await bridge.settle('Still locked')

    await screen.findByText('Still locked')
    await waitFor(() => expect(screen.queryByText('Locked')).toBeNull())
    expect([bridge.call.mock.calls.length, whileRetrying, toastTitles()]).toEqual([
      2,
      'archive',
      ['Could not archive brave-otter']
    ])
  })
})

const bulkPane = (n: number) =>
  `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}` as PaneId
const bulkTarget = (n: number) => ({ paneId: bulkPane(n), name: `thread-${n}` })
const bulkTargets = (count: number) => {
  const [first, ...rest] = Array.from({ length: count }, (_, index) => bulkTarget(index + 1))
  if (first === undefined) throw new Error('no targets')
  return [first, ...rest] as const
}

function BulkProbe({ count }: { readonly count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <BulkRow key={bulkPane(index + 1)} paneId={bulkPane(index + 1)} />
  ))
}

function BulkRow({ paneId }: { readonly paneId: PaneId }) {
  return <output aria-label={`retirement of ${paneId}`}>{useRetirement(paneId) ?? 'none'}</output>
}

const renderBulkProbe = (count: number) =>
  render(
    <Toaster>
      <BulkProbe count={count} />
    </Toaster>
  )

const bulkShown = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => screen.getByLabelText(`retirement of ${bulkPane(index + 1)}`).textContent
  )

const calledPanes = (call: ReturnType<typeof installBridge>['call']) =>
  call.mock.calls.map((args: ReadonlyArray<unknown>) => args[0])

describe('archiveAllInBackground', () => {
  it('shows every target as archiving before the first archive finishes', async () => {
    const bridge = installBridge()
    renderBulkProbe(3)

    await act(async () => archiveAllInBackground(bulkTargets(3)))
    const whileRunning = bulkShown(3)
    for (let settled = 0; settled < 3; settled++) await bridge.settle(null)

    expect([whileRunning, bulkShown(3)]).toEqual([
      ['archive', 'archive', 'archive'],
      ['none', 'none', 'none']
    ])
  })

  it('archives the targets in order and starts each only after the previous one finishes', async () => {
    const bridge = installBridge()
    renderBulkProbe(3)

    await act(async () => archiveAllInBackground(bulkTargets(3)))
    const callsBeforeFirstFinished = calledPanes(bridge.call)
    await bridge.settle(null)
    await bridge.settle(null)
    await bridge.settle(null)

    expect([callsBeforeFirstFinished, calledPanes(bridge.call)]).toEqual([
      [bulkPane(1)],
      [bulkPane(1), bulkPane(2), bulkPane(3)]
    ])
  })

  it('starts a second bulk archive only after the first has finished', async () => {
    const bridge = installBridge()
    renderBulkProbe(3)

    await act(async () => archiveAllInBackground([bulkTarget(1), bulkTarget(2)]))
    await act(async () => archiveAllInBackground([bulkTarget(3)]))
    await bridge.settle(null)
    const afterFirstFinished = calledPanes(bridge.call)
    await bridge.settle(null)
    await waitFor(() => expect(bridge.call).toHaveBeenCalledTimes(3))
    await bridge.settle(null)

    expect([afterFirstFinished, calledPanes(bridge.call)]).toEqual([
      [bulkPane(1), bulkPane(2)],
      [bulkPane(1), bulkPane(2), bulkPane(3)]
    ])
  })

  it('archives the later targets after one fails', async () => {
    const bridge = installBridge()
    renderBulkProbe(3)

    await act(async () => archiveAllInBackground(bulkTargets(3)))
    await bridge.settle('Locked')
    await bridge.settle(null)
    await bridge.settle(null)

    expect(calledPanes(bridge.call)).toEqual([bulkPane(1), bulkPane(2), bulkPane(3)])
  })

  it('skips a target that is already being retired', async () => {
    const bridge = installBridge()
    renderBulkProbe(2)

    act(() => retireInBackground(bulkTarget(1), 'delete'))
    await act(async () => archiveAllInBackground(bulkTargets(2)))
    await bridge.settle(null)
    await bridge.settle(null)

    expect(calledPanes(bridge.call)).toEqual([bulkPane(1), bulkPane(2)])
  })

  it('shows no toast when every archive succeeds', async () => {
    const bridge = installBridge()
    renderBulkProbe(2)

    await act(async () => archiveAllInBackground(bulkTargets(2)))
    await bridge.settle(null)
    await bridge.settle(null)

    expect(toastTitles()).toEqual([])
  })

  it('reports a single failure with the toast of a single archive', async () => {
    const bridge = installBridge()
    renderBulkProbe(2)

    await act(async () => archiveAllInBackground(bulkTargets(2)))
    await bridge.settle(null)
    await bridge.settle('Locked')

    await screen.findByText('Could not archive thread-2')
    expect(toastTitles()).toEqual(['Could not archive thread-2'])
  })

  it('reports several failures in one toast that lists the first 5 with the first line of each reason', async () => {
    const bridge = installBridge()
    renderBulkProbe(6)

    await act(async () => archiveAllInBackground(bulkTargets(6)))
    for (let settled = 0; settled < 6; settled++) await bridge.settle('Locked\ngit said more')

    const toast = await screen.findByRole('dialog', { name: 'Could not archive 6 threads' })
    expect([
      toastTitles(),
      document.getElementById(toast.getAttribute('aria-describedby') ?? '')?.textContent
    ]).toEqual([
      ['Could not archive 6 threads'],
      'thread-1: Locked; thread-2: Locked; thread-3: Locked; thread-4: Locked; thread-5: Locked; and 1 more'
    ])
  })

  it('archives only the failed threads again from Try again', async () => {
    const bridge = installBridge()
    renderBulkProbe(3)
    await act(async () => archiveAllInBackground(bulkTargets(3)))
    await bridge.settle('Locked')
    await bridge.settle(null)
    await bridge.settle('Locked')
    await screen.findByText('Could not archive 2 threads')

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    await bridge.settle(null)
    await bridge.settle(null)

    expect(calledPanes(bridge.call).slice(3)).toEqual([bulkPane(1), bulkPane(3)])
  })

  it('closes the several-failures toast when one of its threads is retired again', async () => {
    const bridge = installBridge()
    renderBulkProbe(2)
    await act(async () => archiveAllInBackground(bulkTargets(2)))
    await bridge.settle('Locked')
    await bridge.settle('Locked')
    await screen.findByText('Could not archive 2 threads')

    act(() => retireInBackground(bulkTarget(2), 'delete'))
    await bridge.settle(null)

    await waitFor(() => expect(toastTitles()).toEqual([]))
  })
})
