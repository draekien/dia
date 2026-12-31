// @vitest-environment jsdom

import { Toaster } from '@dia/renderer-plugin'
import { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import { PROJECT_REGISTERED_EVENT, type ProjectRegistered } from '@dia-plugin/dia-workspace/ui'
import type { ImportableSession } from '@dia-plugin/dia-workspace/workspace'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgedActions, fakeWorkspaceUi, provideWorkspaceUi } from '../../dia-workspace/ui.fake'
import { useImportOffer } from './use-import-offer'

const PROJECT_ID = ProjectId.make('00000000-0000-4000-8000-000000000001')
const DIRECTORY = 'F:/Dev/dia'

const session = (id: string): ImportableSession => ({
  sessionId: SessionId.make(id),
  title: id,
  startedAt: 1_000
})

const installBridge = (listed: ReadonlyArray<ImportableSession> | null) => {
  const bridge = { listImportableSessions: vi.fn(() => Promise.resolve(listed)) }
  Object.assign(window, { dia: bridge })
  return bridge
}

function Offer({ onImport }: { readonly onImport: (projectId: ProjectId) => void }) {
  useImportOffer(onImport)
  return null
}

const mount = (onImport: (projectId: ProjectId) => void) =>
  render(
    <Toaster>
      <Offer onImport={onImport} />
    </Toaster>
  )

const registerProject = async () => {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent<ProjectRegistered>(PROJECT_REGISTERED_EVENT, {
        detail: { projectId: PROJECT_ID, directory: DIRECTORY }
      })
    )
  })
}

const toastTitles = () => {
  const stack = screen.queryByRole('region', { name: 'Notifications' })
  return stack === null
    ? []
    : within(stack)
        .queryAllByRole('heading')
        .map((title) => title.textContent)
}

beforeEach(async () => {
  await provideWorkspaceUi({ ...fakeWorkspaceUi({}), actions: bridgedActions() })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('useImportOffer', () => {
  it('offers to import when the new project has sessions, and opens the import from Import…', async () => {
    installBridge([session('s-1'), session('s-2')])
    const onImport = vi.fn()
    mount(onImport)

    await registerProject()
    fireEvent.click(await screen.findByRole('button', { name: 'Import…' }))

    expect(toastTitles()).toEqual(['Found 2 sessions for this project'])
    expect(onImport).toHaveBeenCalledWith(PROJECT_ID)
  })

  it('offers nothing when the new project has no sessions', async () => {
    const bridge = installBridge([])
    mount(vi.fn())

    await registerProject()
    await waitFor(() => expect(bridge.listImportableSessions).toHaveBeenCalledWith(PROJECT_ID))

    expect(toastTitles()).toEqual([])
  })
})
