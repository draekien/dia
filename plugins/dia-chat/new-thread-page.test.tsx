// @vitest-environment jsdom

import type { ModelOption } from '@dia-plugin/dia-agent-adapters/models'
import {
  EMPTY_MODEL_PREFERENCES,
  type ModelPreferences
} from '@dia-plugin/dia-agent-adapters/models'
import { AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import type { ThreadTargetEntry } from '@dia-plugin/dia-chat/slots'
import type { BranchList } from '@dia-plugin/dia-git/calls'
import type { Draft, ThreadTarget } from '@dia-plugin/dia-workspace/ui'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import {
  DEFAULT_WORKSPACE_SETTINGS,
  RepositoryDefaultBase,
  type WorkspaceSettings
} from '@dia-plugin/dia-worktrees/calls'
import { WorktreesKey } from '@dia-plugin/dia-worktrees/worktrees'
import { RegistryContext } from '@effect/atom-react'
import { Uuid } from '@shared/domain/uuid'
import type { ListEntry } from '@shared/plugin/list-slot'
import type { PluginInfo } from '@shared/plugin/manifest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DateTime, Effect } from 'effect'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { SparklesIcon } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { fakeAgentAdaptersUi } from '../dia-agent-adapters/ui.fake'
import { fakeWorkspaceUi, workspaceUiPlugin } from '../dia-workspace/ui.fake'
import { NewThreadPage as Page, startingSelection } from './new-thread-page'

const slashCommandsFor = vi.hoisted(() => vi.fn())

vi.mock('./hooks/use-slash-commands', () => ({ useSlashCommands: slashCommandsFor }))

const BRANCHES: BranchList = {
  head: { _tag: 'OnBranch', branch: 'main' },
  defaultBase: 'origin/main',
  branches: [
    { name: 'main', remote: null },
    { name: 'origin/main', remote: 'origin' }
  ]
}

const git = vi.hoisted(() => ({
  settings: undefined as unknown,
  worktreesLoaded: false,
  branchesLoading: false
}))

vi.mock('./hooks/use-workspace-settings', () => ({ useWorkspaceSettings: () => git.settings }))
vi.mock('./hooks/use-branches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hooks/use-branches')>()),
  useBranches: (directory: string | null) => [
    directory === null || git.branchesLoading
      ? { _tag: 'Loading' }
      : { _tag: 'Loaded', list: BRANCHES },
    () => {}
  ]
}))

let registry: AtomRegistry.AtomRegistry

const NewThreadPage = ({ draftId }: { readonly draftId: Uuid }) => (
  <RegistryContext.Provider value={registry}>
    <QueryClientProvider client={new QueryClient()}>
      <Page draftId={draftId} />
    </QueryClientProvider>
  </RegistryContext.Provider>
)

const DRAFT = Uuid.make('00000000-0000-4000-8000-0000000000d1')
const PROJECT = ProjectId.make('00000000-0000-4000-8000-000000000001')
const SONNET = 'claude-sonnet-5-5'
const CLAUDE = 'dia-claude-code'
const OTHER = 'other-adapter'

const model = (value: string): ModelOption => ({
  value,
  displayName: value,
  description: '',
  adaptiveThinking: true,
  effortLevels: [],
  autoMode: true,
  fastMode: false
})

const ready = (models: readonly [ModelOption, ...Array<ModelOption>]) =>
  ({ _tag: 'Ready', models, fetchedAt: DateTime.makeUnsafe(0), refreshing: false }) as const

const state = vi.hoisted(() => ({
  preferences: { adapters: {}, defaults: {} } as ModelPreferences.ModelPreferences,
  workspace: undefined as Workspace | undefined,
  drafts: [] as Array<Draft>,
  entries: [] as Array<unknown>,
  completed: [] as Array<[string, unknown]>
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  return {
    ...original,
    useList: () => state.entries
  }
})

vi.mock('./hooks/use-attachment-types', () => ({ useAttachmentTypes: () => [] }))

const workspaceWith = (isGitRepo: boolean): Workspace => ({
  projects: [
    {
      project: {
        projectId: PROJECT,
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'atlas',
        isGitRepo
      },
      tabs: []
    }
  ],
  visibleTab: null
})

const draftFor = (target: ThreadTarget | null, text: string): Draft => ({
  draftId: DRAFT,
  target,
  text,
  selection: null,
  thinkingLevel: null,
  permissionMode: null,
  workspace: { _tag: 'DefaultWorkspace' },
  sentAs: null
})

const assistant = (send: ThreadTargetEntry['send']): ListEntry<ThreadTargetEntry> => ({
  id: 'assistant',
  order: 10,
  label: 'Assistant',
  icon: SparklesIcon,
  send,
  key: { plugin: 'sample-plugin', id: 'assistant' }
})

const loadedPlugins = (): ReadonlyArray<PluginInfo> =>
  git.worktreesLoaded
    ? [
        {
          name: 'dia-worktrees',
          category: 'feature',
          origin: 'default',
          root: 'plugins/dia-worktrees',
          status: { _tag: 'Loaded' },
          memoryBytes: 0,
          provides: [WorktreesKey.name]
        }
      ]
    : []

let createTab: ReturnType<typeof vi.fn<(request: { readonly paneId: string }) => void>>
let failCreate: (event: { paneId: string; reason: string }) => void

beforeEach(async () => {
  const adaptersUi = fakeAgentAdaptersUi({
    adapters: [{ id: CLAUDE, label: 'Claude Code', textGeneration: true }],
    catalogs: { [CLAUDE]: ready([model(SONNET)]) },
    preferences: () => state.preferences
  })
  registry = AtomRegistry.make()
  const drafts = Atom.writable(
    () => state.drafts,
    (ctx, value: Array<Draft>) => ctx.setSelf(value)
  )
  const fake = fakeWorkspaceUi(
    { workspace: () => state.workspace },
    {
      saveDraft: (draft) => {
        state.drafts = [...state.drafts.filter((saved) => saved.draftId !== draft.draftId), draft]
        registry.set(drafts, state.drafts)
      },
      completeDraft: (draftId, target) => {
        state.completed.push([draftId, target])
      },
      createTab: (request) => createTab(request),
      onCreateTabFailed: (listener) => {
        failCreate = listener
        return () => {}
      }
    }
  )
  await startRendererRegistry({
    'dia-agent-adapters': (ctx) => ctx.provide(AgentAdaptersUiKey, adaptersUi),
    'dia-workspace': workspaceUiPlugin({ ...fake, drafts }),
    'dia-worktrees': () => Effect.void
  })
  state.workspace = workspaceWith(false)
  git.settings = DEFAULT_WORKSPACE_SETTINGS
  git.worktreesLoaded = false
  git.branchesLoading = false
  state.preferences = EMPTY_MODEL_PREFERENCES
  state.drafts = []
  state.entries = []
  state.completed = []
  createTab = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
  slashCommandsFor.mockReset()
  slashCommandsFor.mockReturnValue({ commands: [], loading: false })
  failCreate = () => {}
  Object.assign(window, {
    dia: {
      pathForFile: () => '',
      plugins: {
        call: () => Promise.resolve({ _tag: 'Success', value: [] }),
        list: () => Promise.resolve(loadedPlugins()),
        onStatusChanged: () => () => {}
      }
    }
  })
})

afterEach(cleanup)

const sendButton = () => screen.getByRole('button', { name: 'Send' })

describe('startingSelection', () => {
  const adapters = [{ id: CLAUDE }, { id: OTHER }]
  const haiku = { backend: CLAUDE, model: 'claude-haiku-5-5' }
  const sonnet = { backend: CLAUDE, model: SONNET }
  const alpha = { backend: OTHER, model: 'alpha' }
  const catalogs = new Map([
    [CLAUDE, ready([model(haiku.model), model(SONNET)])],
    [OTHER, ready([model('alpha')])]
  ])

  it('keeps the chosen selection while a picker group offers it', () => {
    expect(startingSelection(adapters, catalogs, EMPTY_MODEL_PREFERENCES, alpha)).toEqual(alpha)
  })

  it('falls back to the stored default selection when the chosen one is not offered', () => {
    const preferences = { adapters: {}, defaults: { selection: sonnet } }
    const retired = { backend: CLAUDE, model: 'claude-retired' }

    expect(startingSelection(adapters, catalogs, preferences, retired)).toEqual(sonnet)
  })

  it('does not take a model name of another adapter as the same model', () => {
    const chosen = { backend: OTHER, model: SONNET }

    expect(startingSelection(adapters, catalogs, EMPTY_MODEL_PREFERENCES, chosen)).toEqual(haiku)
  })

  it('falls back to the first model of the first adapter when nothing else applies', () => {
    expect(startingSelection(adapters, catalogs, EMPTY_MODEL_PREFERENCES, null)).toEqual(haiku)
  })

  it('skips an adapter whose list is not ready', () => {
    const loading = new Map([[OTHER, ready([model('alpha')])]])

    expect(startingSelection(adapters, loading, EMPTY_MODEL_PREFERENCES, null)).toEqual(alpha)
  })

  it('leaves out the hidden models of an adapter', () => {
    const preferences = {
      adapters: { [CLAUDE]: { models: { [haiku.model]: 'hidden' as const } } },
      defaults: {}
    }

    expect(startingSelection(adapters, catalogs, preferences, null)).toEqual(sonnet)
  })

  it('is undefined while no model is offered', () => {
    expect(startingSelection([], new Map(), EMPTY_MODEL_PREFERENCES, null)).toBeUndefined()
  })
})

describe('NewThreadPage for a project', () => {
  it('names the project in the headline', () => {
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '')]

    render(<NewThreadPage draftId={DRAFT} />)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'What are we building today in atlas?'
    )
  })

  it('asks the Host to create the tab with the draft text as its first message', () => {
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '  Fix the login  ')]
    render(<NewThreadPage draftId={DRAFT} />)

    fireEvent.click(sendButton())

    const [request] = createTab.mock.calls[0] ?? []
    expect(request).toMatchObject({
      projectId: PROJECT,
      model: SONNET,
      backend: CLAUDE,
      worktree: null,
      firstMessage: { text: 'Fix the login', attachments: [] }
    })
    expect(state.drafts[0]?.sentAs).toBe(request.paneId)
  })

  it('keeps the draft and shows the reason when the Host cannot create the tab', async () => {
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, 'Fix the login')]
    const { rerender } = render(<NewThreadPage draftId={DRAFT} />)
    fireEvent.click(sendButton())
    rerender(<NewThreadPage draftId={DRAFT} />)
    const paneId = state.drafts[0]?.sentAs ?? ''

    failCreate({ paneId, reason: 'The worktree directory already exists' })

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The worktree directory already exists'
    )
    expect(state.drafts.map((draft) => draft.text)).toEqual(['Fix the login'])
    expect(state.completed).toEqual([])
  })

  it('does not send an empty message', () => {
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '   ')]
    render(<NewThreadPage draftId={DRAFT} />)

    fireEvent.click(sendButton())

    expect(createTab).not.toHaveBeenCalled()
  })
})

describe('NewThreadPage for a plugin target', () => {
  const target: ThreadTarget = {
    _tag: 'PluginThreadTarget',
    plugin: 'sample-plugin',
    id: 'assistant'
  }

  it('hands the text to the target and completes the draft', async () => {
    const send = vi.fn((_text: string) => Effect.void)
    state.entries = [assistant(send)]
    state.drafts = [draftFor(target, 'Plan the release')]
    render(<NewThreadPage draftId={DRAFT} />)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'What are we building today with the Assistant?'
    )
    fireEvent.click(sendButton())

    await waitFor(() => expect(state.completed).toEqual([[DRAFT, target]]))
    expect(send).toHaveBeenCalledWith('Plan the release')
    expect(createTab).not.toHaveBeenCalled()
  })

  it("shows the target's refusal and keeps the draft", async () => {
    state.entries = [assistant(() => Effect.fail('The sample target is turned off.'))]
    state.drafts = [draftFor(target, 'Plan the release')]
    render(<NewThreadPage draftId={DRAFT} />)

    fireEvent.click(sendButton())

    expect((await screen.findByRole('alert')).textContent).toBe('The sample target is turned off.')
    expect(state.completed).toEqual([])
  })
})

describe('NewThreadPage with nowhere to start', () => {
  it('offers to add a project and disables the composer', () => {
    state.workspace = { projects: [], visibleTab: null }

    render(<NewThreadPage draftId={DRAFT} />)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'What are we building today?'
    )
    expect(screen.getByRole('button', { name: 'Add a project…' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Message dia' }).hasAttribute('disabled')).toBe(
      true
    )
  })
})

describe('NewThreadPage command completion', () => {
  const review = { name: 'review', description: 'Review the diff', argumentHint: '', aliases: [] }

  it('reads commands for the selected project directory', () => {
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '')]

    render(<NewThreadPage draftId={DRAFT} />)

    expect(slashCommandsFor).toHaveBeenCalledWith('dia-claude-code', '/repo')
  })

  it('reads no commands for a plugin target', () => {
    state.entries = [assistant(() => Effect.void)]
    state.drafts = [
      draftFor({ _tag: 'PluginThreadTarget', plugin: 'sample-plugin', id: 'assistant' }, '')
    ]

    render(<NewThreadPage draftId={DRAFT} />)

    expect(slashCommandsFor).toHaveBeenCalledWith('dia-claude-code', null)
  })

  it('shows Loading commands… while the project commands load', () => {
    slashCommandsFor.mockReturnValue({ commands: [], loading: true })
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '')]

    render(<NewThreadPage draftId={DRAFT} />)

    expect(screen.getByText('Loading commands…')).toBeTruthy()
  })

  it('completes the highlighted command on Enter without sending', () => {
    slashCommandsFor.mockReturnValue({ commands: [review], loading: false })
    state.drafts = [draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, '/re')]
    render(<NewThreadPage draftId={DRAFT} />)
    const input = screen.getByRole('combobox', { name: 'Message dia' }) as HTMLTextAreaElement
    input.setSelectionRange(3, 3)
    fireEvent.select(input)

    fireEvent.keyDown(input, { key: 'Enter' })

    expect(state.drafts[0]?.text).toBe('/review ')
    expect(createTab).not.toHaveBeenCalled()
  })
})

const worktreeByDefault: WorkspaceSettings = {
  defaults: { workspace: 'Worktree', base: RepositoryDefaultBase.make({}) },
  projects: {},
  worktreesFolder: null
}

describe('NewThreadPage workspace defaults', async () => {
  const projectDraft = (fields: Partial<Draft> = {}): Draft => ({
    ...draftFor({ _tag: 'ProjectTarget', projectId: PROJECT }, 'Fix the login'),
    ...fields
  })
  const sentWorktree = () =>
    (
      createTab.mock.calls[0]?.[0] as
        | { readonly worktree?: unknown; readonly paneId: string }
        | undefined
    )?.worktree

  const renderSettled = () =>
    act(async () => {
      render(<NewThreadPage draftId={DRAFT} />)
    })

  beforeEach(() => {
    state.workspace = workspaceWith(true)
    git.worktreesLoaded = true
    git.settings = worktreeByDefault
  })

  it("starts a worktree from the repository's default base when dia defaults to Worktree", async () => {
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(
      screen.getByRole('button', { name: 'Workspace: Worktree from origin/main' })
    ).toBeTruthy()
    expect(sentWorktree()).toEqual({ base: 'origin/main' })
  })

  it("works in the checkout when the project overrides dia's Worktree default with Checkout", async () => {
    git.settings = {
      ...worktreeByDefault,
      projects: { [PROJECT]: { workspace: 'Checkout', base: null } }
    }
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(sentWorktree()).toBeNull()
  })

  it('keeps the checkout a draft chose over a Worktree default', async () => {
    state.drafts = [projectDraft({ workspace: { _tag: 'ChosenWorkspace', worktree: null } })]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(sentWorktree()).toBeNull()
  })

  it('works in the project directory of a project that is not a git repo', async () => {
    state.workspace = workspaceWith(false)
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(sentWorktree()).toBeNull()
  })

  it('holds Send until the workspace settings arrive', async () => {
    git.settings = undefined
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(createTab).not.toHaveBeenCalled()
  })

  it("holds Send for a worktree until the project's branches load", async () => {
    git.branchesLoading = true
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(createTab).not.toHaveBeenCalled()
  })

  it('sends a draft that chose the checkout while the branches still load', async () => {
    git.branchesLoading = true
    state.drafts = [projectDraft({ workspace: { _tag: 'ChosenWorkspace', worktree: null } })]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(sentWorktree()).toBeNull()
  })

  it('saves the worktree it sent on the draft, so a later change of defaults does not alter it', async () => {
    state.drafts = [projectDraft()]
    await renderSettled()

    fireEvent.click(sendButton())

    expect(state.drafts[0]?.workspace).toEqual({
      _tag: 'ChosenWorkspace',
      worktree: { base: 'origin/main' }
    })
  })

  it('offers the worktree control while dia-settings is not loaded', async () => {
    state.drafts = [projectDraft()]
    await renderSettled()

    expect(
      screen.getByRole('button', { name: 'Workspace: Worktree from origin/main' })
    ).toBeTruthy()
  })

  it('holds Send until it knows whether worktrees are available', () => {
    state.drafts = [projectDraft()]
    render(<NewThreadPage draftId={DRAFT} />)

    fireEvent.click(sendButton())

    expect(createTab).not.toHaveBeenCalled()
  })
})
