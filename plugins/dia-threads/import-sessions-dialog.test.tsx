// @vitest-environment jsdom

import { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import type { ImportableSession, Project } from '@dia-plugin/dia-workspace/workspace'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgedActions, fakeWorkspaceUi, provideWorkspaceUi } from '../dia-workspace/ui.fake'
import { ImportSessionsDialog } from './import-sessions-dialog'

const PROJECT: Project = {
  projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
  directory: 'F:/Dev/dia',
  directoryKey: 'f:/dev/dia',
  displayName: 'dia',
  isGitRepo: true
}

const session = (id: string, title: string, startedAt: number): ImportableSession => ({
  sessionId: SessionId.make(id),
  title,
  startedAt
})

const NEWER = session('s-newer', 'Fix the anchor', 2_000)
const OLDER = session('s-older', 'Write the docs', 1_000)

const installBridge = (listed: ReadonlyArray<ImportableSession> | null) => {
  const bridge = {
    listImportableSessions: vi.fn(() => Promise.resolve(listed)),
    importSessions: vi.fn((_projectId: string, ids: ReadonlyArray<string>) =>
      Promise.resolve(ids.length)
    )
  }
  Object.assign(window, { dia: bridge })
  return bridge
}

const importButton = () => screen.getByRole('button', { name: /^Import/ })

beforeEach(async () => {
  await provideWorkspaceUi({ ...fakeWorkspaceUi({}), actions: bridgedActions() })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('ImportSessionsDialog', () => {
  it('disables importing until a session is ticked', async () => {
    installBridge([NEWER, OLDER])
    render(<ImportSessionsDialog project={PROJECT} onClose={() => {}} />)

    await screen.findByText('Fix the anchor')

    expect(importButton()).toHaveProperty('disabled', true)
  })

  it('imports only the ticked session and closes', async () => {
    const bridge = installBridge([NEWER, OLDER])
    const onClose = vi.fn()
    render(<ImportSessionsDialog project={PROJECT} onClose={onClose} />)

    fireEvent.click(await screen.findByText('Write the docs'))
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 session' }))

    expect(bridge.importSessions).toHaveBeenCalledWith(PROJECT.projectId, ['s-older'])
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('imports every listed session after Select all', async () => {
    const bridge = installBridge([NEWER, OLDER])
    render(<ImportSessionsDialog project={PROJECT} onClose={() => {}} />)

    await screen.findByText('Fix the anchor')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 sessions' }))

    expect(bridge.importSessions).toHaveBeenCalledWith(PROJECT.projectId, ['s-newer', 's-older'])
  })

  it('names a session with a blank title as untitled', async () => {
    installBridge([session('s-blank', '  ', 1_000)])
    render(<ImportSessionsDialog project={PROJECT} onClose={() => {}} />)

    expect(await screen.findByText('Untitled session')).toBeDefined()
  })

  it('says there is nothing to import, with the directory, when no session is listed', async () => {
    installBridge([])
    render(<ImportSessionsDialog project={PROJECT} onClose={() => {}} />)

    expect(await screen.findByText('No sessions to import')).toBeDefined()
    expect(screen.getByText('F:/Dev/dia')).toBeDefined()
  })

  it('says the project is gone when the Host no longer has it', async () => {
    installBridge(null)
    render(<ImportSessionsDialog project={PROJECT} onClose={() => {}} />)

    expect(await screen.findByText('This project is no longer available.')).toBeDefined()
  })
})
