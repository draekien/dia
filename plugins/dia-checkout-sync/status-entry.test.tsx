// @vitest-environment jsdom

import { TooltipProvider } from '@dia/renderer-plugin'
import { type SettingsLocation, SettingsUiKey } from '@dia-plugin/dia-settings/ui'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import {
  type CheckoutSyncStatus,
  FastForwarded,
  Skipped,
  SyncEvery,
  ThreadRunning,
  UpToDate
} from './calls'
import { CheckoutSyncEntry } from './status-entry'

const STATUS: CheckoutSyncStatus = {
  schedule: SyncEvery.make({ minutes: 5 }),
  projects: [
    {
      projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
      name: 'dia',
      at: 0,
      outcome: FastForwarded.make({ commits: 3 })
    },
    {
      projectId: ProjectId.make('00000000-0000-4000-8000-000000000002'),
      name: 'meta',
      at: 0,
      outcome: UpToDate.make({})
    },
    {
      projectId: ProjectId.make('00000000-0000-4000-8000-000000000003'),
      name: 'blog',
      at: 0,
      outcome: Skipped.make({ reason: ThreadRunning.make({}) })
    }
  ]
}

const show = (value: Option.Option<CheckoutSyncStatus> | undefined) =>
  render(
    <TooltipProvider>
      <CheckoutSyncEntry
        statusAtom={Atom.make(
          value === undefined ? AsyncResult.initial() : AsyncResult.success(value)
        )}
      />
    </TooltipProvider>
  )

afterEach(cleanup)

describe('CheckoutSyncEntry', () => {
  it('counts the synced and skipped checkouts', () => {
    show(Option.some(STATUS))

    expect(screen.getByRole('button', { name: 'Checkouts: 2 synced, 1 skipped' })).toBeTruthy()
  })

  it('lists each project outcome in its tooltip', async () => {
    show(Option.some(STATUS))

    fireEvent.focus(screen.getByRole('button'))

    expect((await screen.findByText('dia')).parentElement?.textContent).toMatch(
      /^dia: pulled 3 commits at /
    )
    expect(screen.getByText('blog').parentElement?.textContent).toMatch(
      /^blog: skipped, a thread is running in it at /
    )
  })

  it('opens Settings at the checkout sync page when clicked', async () => {
    const open = vi.fn<(location?: SettingsLocation) => void>()
    await startRendererRegistry({
      'dia-settings': (ctx) => ctx.provide(SettingsUiKey, { open, close: () => {} })
    })
    show(Option.some(STATUS))

    fireEvent.click(screen.getByRole('button'))

    expect(open.mock.calls).toEqual([[{ plugin: 'dia-checkout-sync', id: 'checkout-sync' }]])
  })

  it('renders nothing while the host entry is not serving', () => {
    const { container } = show(Option.none())

    expect(container.textContent).toBe('')
  })

  it('renders nothing before the first status arrives', () => {
    const { container } = show(undefined)

    expect(container.textContent).toBe('')
  })
})
