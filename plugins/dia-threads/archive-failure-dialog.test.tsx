// @vitest-environment jsdom
// @effect-diagnostics newPromise:off -- the test holds an archive call open with a manually resolved Promise.

import { Toaster } from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Effect, Exit, Option, Scope } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { bridgedActions } from '../dia-workspace/ui.fake'
import { ArchiveFailureDialog } from './archive-failure-dialog'
import { archiveChecks, clearArchiveFailure, hideArchiveFailures } from './archive-failures'
import {
  archiveAllInBackground,
  bindRetirementActions,
  retireInBackground
} from './background-retirement'
import type { ArchiveLeftover, ArchiveLeftoverProps } from './slots'

bindRetirementActions(() => bridgedActions())

const pane = (n: number) => `00000000-0000-4000-8000-00000000040${n}` as PaneId
const target = (n: number, worktreePath?: string) => ({
  paneId: pane(n),
  name: `thread-${n}`,
  worktreePath
})

const installBridge = () => {
  const pending: Array<(reason: string | null) => void> = []
  const calls: Array<string> = []
  Object.assign(window, {
    dia: {
      archiveTab: (paneId: string) =>
        new Promise<string | null>((resolve) => {
          calls.push(paneId)
          pending.push(resolve)
        })
    }
  })
  const settle = (reason: string | null) => act(async () => pending.shift()?.(reason))
  return { calls, settle }
}

const leftover = (
  reason: string,
  next: () => Option.Option<ArchiveLeftover>,
  seen: Array<ArchiveLeftoverProps> = []
): ArchiveLeftover => ({
  summary: 'Programs may be holding files in it.',
  retry: Effect.sync(next),
  renderDetails: (props) => {
    seen.push(props)
    return <p>{reason}</p>
  }
})

let scope: Scope.Closeable | undefined

const addCheck = async (found: ArchiveLeftover, events: Array<unknown> = []) => {
  scope = Effect.runSync(Scope.make())
  await Effect.runPromise(
    archiveChecks
      .add({
        watch: ({ worktreePath }) =>
          Effect.sync(() => {
            events.push(['watch', worktreePath])
            return (archived: boolean) =>
              Effect.sync(() => {
                events.push(['settle', archived])
                return archived ? Option.some(found) : Option.none()
              })
          })
      })
      .pipe(Scope.provide(scope))
  )
}

const mount = () =>
  render(
    <Toaster>
      <ArchiveFailureDialog />
    </Toaster>
  )

const showDetails = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Show details' }))
const dialog = () => screen.getByRole('alertdialog')
const title = () => within(dialog()).getByRole('heading', { level: 2 }).textContent
const tryAgain = () =>
  act(async () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Try again' })))
const toasts = () => screen.queryAllByRole('button', { name: 'Show details' }).length

afterEach(async () => {
  act(() => {
    hideArchiveFailures()
    for (const n of [1, 2]) clearArchiveFailure(pane(n))
  })
  if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
  scope = undefined
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('ArchiveFailureDialog', () => {
  it('opens from Show details with the reason the thread was not archived', async () => {
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1), 'archive'))
    await bridge.settle('The worktree is busy')
    const before = screen.queryByRole('alertdialog')

    await showDetails()

    expect([
      before,
      title(),
      within(dialog()).queryByText('The worktree is busy') !== null
    ]).toEqual([null, 'Could not archive thread-1', true])
  })

  it('archives again from Try again and closes the dialog and toast on success', async () => {
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1), 'archive'))
    await bridge.settle('Busy')
    await showDetails()

    await tryAgain()
    await bridge.settle(null)

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(toasts()).toBe(0))
    expect(bridge.calls).toEqual([pane(1), pane(1)])
  })

  it('keeps the failure when closed, so Show details opens it again', async () => {
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1), 'archive'))
    await bridge.settle('Busy')
    await showDetails()

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await showDetails()

    expect(title()).toBe('Could not archive thread-1')
  })

  it('shows what an archived thread left behind, telling the check before the archive', async () => {
    const events: Array<unknown> = []
    await addCheck(
      leftover('EBUSY: locked', () => Option.none()),
      events
    )
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1, '/trees/one'), 'archive'))
    const beforeArchiveEnded = [...events]
    await bridge.settle(null)

    await showDetails()

    expect([beforeArchiveEnded, events, title()]).toEqual([
      [['watch', '/trees/one']],
      [
        ['watch', '/trees/one'],
        ['settle', true]
      ],
      'thread-1 is archived, but its worktree is still on disk'
    ])
  })

  it('shows the new leftover when removing it fails again, without archiving again', async () => {
    const second = leftover('EPERM: still locked', () => Option.none())
    await addCheck(leftover('EBUSY: locked', () => Option.some(second)))
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1, '/trees/one'), 'archive'))
    await bridge.settle(null)
    await showDetails()

    await tryAgain()

    await within(dialog()).findByText('EPERM: still locked')
    expect(bridge.calls).toEqual([pane(1)])
  })

  it('closes once the leftover is removed after its cause is cleared', async () => {
    const seen: Array<ArchiveLeftoverProps> = []
    await addCheck(leftover('EBUSY: locked', () => Option.none(), seen))
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1, '/trees/one'), 'archive'))
    await bridge.settle(null)
    await showDetails()

    await act(async () => seen.at(-1)?.onCleared())

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('disarms on the first Escape and closes on the second', async () => {
    const seen: Array<ArchiveLeftoverProps> = []
    await addCheck(leftover('EBUSY: locked', () => Option.none(), seen))
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1, '/trees/one'), 'archive'))
    await bridge.settle(null)
    await showDetails()
    let disarmed = 0
    act(() =>
      seen.at(-1)?.onArmedChange(() => {
        disarmed += 1
        seen.at(-1)?.onArmedChange(undefined)
      })
    )

    fireEvent.keyDown(dialog(), { key: 'Escape' })
    const afterFirst = [disarmed, screen.queryByRole('alertdialog') !== null]
    fireEvent.keyDown(dialog(), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(afterFirst).toEqual([1, true])
  })

  it('closes the toast while the dialog shows its failure, and brings it back on Close', async () => {
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1), 'archive'))
    await bridge.settle('Busy')
    await showDetails()
    await waitFor(() => expect(toasts()).toBe(0))

    await tryAgain()
    await bridge.settle('Still busy')
    const whileOpen = toasts()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(toasts()).toBe(1))
    expect(whileOpen).toBe(0)
  })

  it('keeps the shown thread when Show details adds another', async () => {
    const bridge = installBridge()
    mount()
    act(() => retireInBackground(target(1), 'archive'))
    act(() => retireInBackground(target(2), 'archive'))
    await bridge.settle('Busy')
    await showDetails()
    await bridge.settle('Gone')

    fireEvent.click(await screen.findByText('Show details'))

    expect(title()).toBe('Could not finish archiving 2 threads')
  })

  it('lists every failed thread of a bulk archive in one dialog', async () => {
    const bridge = installBridge()
    mount()
    await act(async () => archiveAllInBackground([target(1), target(2)]))
    await bridge.settle('Busy')
    await bridge.settle('Gone')

    await showDetails()

    expect([
      title(),
      within(dialog())
        .getAllByRole('region')
        .map((section) => section.textContent)
    ]).toEqual(['Could not finish archiving 2 threads', ['thread-1Busy', 'thread-2Gone']])
  })
})
