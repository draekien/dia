// @vitest-environment jsdom

import type { ProjectEntry, Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { RegistryProvider } from '@effect/atom-react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgedActions } from '../dia-workspace/ui.fake'
import { ProjectsSettings as Page } from './projects-settings'

const state = vi.hoisted(() => ({
  workspace: undefined as Workspace | undefined,
  revealProject: (_directory: string) => {},
  sections: [] as Array<unknown>,
  folder: null as string | null,
  folderListeners: new Set<() => void>()
}))

const showFolder = (folder: string | null) => {
  state.folder = folder
  for (const listener of state.folderListeners) listener()
}

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  const { useServiceAtom: readServiceAtom, useProvided: readProvided } = original
  const { useSyncExternalStore } = await import('react')
  const subscribe = (listener: () => void) => {
    state.folderListeners.add(listener)
    return () => void state.folderListeners.delete(listener)
  }
  return {
    ...original,
    useServiceAtom: (
      key: { readonly name: string },
      select: (ui: unknown) => unknown,
      fallback: never
    ) => {
      const projectsFolder = useSyncExternalStore(subscribe, () => state.folder)
      return key.name === 'workspaceUi'
        ? select({ workspace: state.workspace, projectsFolder })
        : readServiceAtom(key as never, select as never, fallback)
    },
    useProvided: (key: { readonly name: string }) =>
      key.name === 'workspaceUi' ? { actions } : readProvided(key as never),
    useList: () => state.sections
  }
})

const actions = bridgedActions()

function ProjectsSettings({ initialSection }: { readonly initialSection?: string }) {
  const [section, setSection] = useState<{ id: string; label: string } | undefined>(
    initialSection === undefined ? undefined : { id: initialSection, label: initialSection }
  )
  return (
    <RegistryProvider>
      <Page
        requestedSection={section?.id}
        lastSection={initialSection === undefined ? section?.id : undefined}
        onSectionShown={setSection}
      />
    </RegistryProvider>
  )
}

const projectNameSection = {
  id: 'name',
  order: 1,
  key: { plugin: 'sample-plugin', id: 'name' },
  component: ({ project }: { readonly project: { readonly displayName: string } }) => (
    <p>Settings for {project.displayName}</p>
  )
}

const entry = (n: number, displayName: string, withThread: boolean): ProjectEntry => ({
  project: {
    projectId: ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`),
    directory: `F:/Dev/${displayName}`,
    directoryKey: `f:/dev/${displayName}`,
    displayName,
    isGitRepo: true
  },
  tabs: withThread
    ? [
        {
          name: AgentName.make('build'),
          config: {
            paneId: `00000000-0000-4000-8000-0000000001${n}0`,
            cwd: `F:/Dev/${displayName}`,
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: false
        }
      ]
    : []
})

const stubDia = (stored: string | null, picked: string | null = null) => {
  state.folder = stored
  const dia = {
    setProjectsFolder: vi.fn((folder: string | null) => showFolder(folder)),
    revealPath: (directory: string) => state.revealProject(directory),
    pickDirectory: vi.fn(async (_startIn?: string | null) => picked)
  }
  Object.assign(window, { dia })
  return dia
}

const folderSection = () => screen.getByRole('region', { name: 'Projects folder' })

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  state.revealProject = vi.fn()
  state.sections = [projectNameSection]
  stubDia(null)
  state.workspace = {
    projects: [entry(1, 'dia', true), entry(2, 'skills', false)],
    visibleTab: null
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'dia')
})

describe('ProjectsSettings', () => {
  it('lists every project, including one with no open thread, with its directory', () => {
    render(<ProjectsSettings />)

    expect(
      [screen.getByText('dia'), screen.getByText('skills'), screen.getByText('F:/Dev/skills')].map(
        (node) => node !== null
      )
    ).toEqual([true, true, true])
  })

  it('renders nothing while the workspace has not loaded', () => {
    state.workspace = undefined

    const { container } = render(<ProjectsSettings />)

    expect(container.textContent).toBe('')
  })

  it('opens the removal dialog for the project whose menu was used', async () => {
    render(<ProjectsSettings />)

    fireEvent.click(screen.getByRole('button', { name: 'More actions skills' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove project' }))

    expect(screen.getByRole('dialog').textContent).toContain('skills')
  })

  it('reveals the project directory from the menu', async () => {
    render(<ProjectsSettings />)

    fireEvent.click(screen.getByRole('button', { name: 'More actions skills' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reveal in Explorer' }))

    expect(vi.mocked(state.revealProject).mock.calls).toEqual([['F:/Dev/skills']])
  })

  it('offers Add project when there is no project, and shows a refusal under it', async () => {
    state.workspace = { projects: [], visibleTab: null }
    Object.assign(window, {
      dia: {
        pickDirectory: vi.fn(async () => 'F:/Dev/dia'),
        registerProject: vi.fn(async () => ({ _tag: 'ProjectAlreadyRegisteredError' }))
      }
    })

    render(<ProjectsSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))

    expect(screen.getByText('No projects')).toBeTruthy()
    expect((await screen.findByText('dia already has a project for that directory.')).tagName).toBe(
      'P'
    )
  })

  it("shows the project's page with the sections plugins add when its row is clicked", () => {
    render(<ProjectsSettings />)

    fireEvent.click(screen.getByRole('button', { name: /^skills/ }))

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('skills')
    expect(screen.getByText('Settings for skills')).toBeTruthy()
  })

  it('returns to the project list from a project page', () => {
    render(<ProjectsSettings />)
    fireEvent.click(screen.getByRole('button', { name: /^skills/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))

    expect(screen.getByText('F:/Dev/dia')).toBeTruthy()
    expect(screen.queryByText('Settings for skills')).toBeNull()
  })

  it('shows the project list when the requested section names no project', () => {
    render(<ProjectsSettings initialSection="00000000-0000-4000-8000-000000000009" />)

    expect(screen.getByText('F:/Dev/skills')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })
})

describe('ProjectsSettings projects folder', () => {
  it('shows Not set when no projects folder is stored', async () => {
    render(<ProjectsSettings />)

    expect(await within(folderSection()).findByText('Not set')).toBeTruthy()
  })

  it('disables Clear when no projects folder is stored', async () => {
    render(<ProjectsSettings />)
    await within(folderSection()).findByText('Not set')

    const clear = within(folderSection()).getByRole<HTMLButtonElement>('button', { name: 'Clear' })
    expect(clear.disabled).toBe(true)
  })

  it('shows the stored projects folder', async () => {
    stubDia('F:/Dev')

    render(<ProjectsSettings />)

    expect(await within(folderSection()).findByText('F:/Dev')).toBeTruthy()
  })

  it('shows the projects folder in the empty state too', async () => {
    stubDia('F:/Dev')
    state.workspace = { projects: [], visibleTab: null }

    render(<ProjectsSettings />)

    expect(await within(folderSection()).findByText('F:/Dev')).toBeTruthy()
  })

  it('stores and shows the folder chosen with Choose…', async () => {
    const dia = stubDia(null, 'F:/Dev')
    render(<ProjectsSettings />)

    fireEvent.click(within(folderSection()).getByRole('button', { name: 'Choose…' }))

    expect(await within(folderSection()).findByText('F:/Dev')).toBeTruthy()
    expect(dia.setProjectsFolder.mock.calls).toEqual([['F:/Dev']])
  })

  it('opens the Choose… picker in the stored projects folder', async () => {
    const dia = stubDia('F:/Dev')
    render(<ProjectsSettings />)
    await within(folderSection()).findByText('F:/Dev')

    fireEvent.click(within(folderSection()).getByRole('button', { name: 'Choose…' }))

    expect(dia.pickDirectory.mock.calls).toEqual([['F:/Dev']])
  })

  it('stores nothing when the Choose… picker is cancelled', async () => {
    const dia = stubDia(null, null)
    render(<ProjectsSettings />)

    fireEvent.click(within(folderSection()).getByRole('button', { name: 'Choose…' }))
    await vi.waitFor(() => expect(dia.pickDirectory).toHaveBeenCalled())

    expect(dia.setProjectsFolder).not.toHaveBeenCalled()
  })

  it('clears the stored projects folder and shows Not set', async () => {
    const dia = stubDia('F:/Dev')
    render(<ProjectsSettings />)
    await within(folderSection()).findByText('F:/Dev')

    fireEvent.click(within(folderSection()).getByRole('button', { name: 'Clear' }))

    expect(await within(folderSection()).findByText('Not set')).toBeTruthy()
    expect(dia.setProjectsFolder.mock.calls).toEqual([[null]])
  })
})
