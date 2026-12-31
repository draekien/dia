// @vitest-environment jsdom
// @effect-diagnostics globalDate:off -- check ages are relative to the wall clock the page reads; no Effect runtime exists in the renderer.

import { TooltipProvider } from '@dia/renderer-plugin'
import type {
  AdapterStatusSnapshot,
  ModelCatalogSnapshot,
  ModelOption
} from '@dia-plugin/dia-agent-adapters/models'
import {
  EMPTY_MODEL_PREFERENCES,
  type ModelPreferences
} from '@dia-plugin/dia-agent-adapters/models'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { provideAgentAdaptersUi } from '../dia-agent-adapters/ui.fake'
import { makeAgentAdaptersUi } from '../dia-agent-adapters/ui-atoms'
import { ClaudeCodeModels } from './models-tab'
import { ClaudeCodeHealthLabel, ClaudeCodeOverview } from './overview-tab'

const OPUS: ModelOption = {
  value: 'opus',
  displayName: 'Opus',
  description: '',
  adaptiveThinking: true,
  effortLevels: ['low', 'medium', 'high'],
  autoMode: true,
  fastMode: false
}
const HAIKU: ModelOption = {
  value: 'haiku',
  displayName: 'Haiku',
  description: '',
  adaptiveThinking: true,
  effortLevels: ['low', 'medium', 'high'],
  autoMode: true,
  fastMode: false
}

const catalog = (models: ReadonlyArray<typeof OPUS>): typeof ModelCatalogSnapshot.Encoded => ({
  revision: 1,
  state: {
    _tag: 'Ready',
    models: [models[0], ...models.slice(1)],
    fetchedAt: '2026-10-25T15:00:00.000Z',
    refreshing: false
  }
})

const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString()

const ready = (checkedAt: string): (typeof AdapterStatusSnapshot.Encoded)['status'] => ({
  health: {
    _tag: 'HealthReady',
    version: '2.1.0',
    installPath: 'C:/Users/me/.local/bin/claude.exe',
    email: 'me@example.com',
    checkedAt
  },
  checking: false,
  installPathOverride: null
})

const onClaudeCode = (
  models: Readonly<Record<string, 'favourite' | 'hidden'>>
): ModelPreferences.ModelPreferences => ({
  adapters: { 'dia-claude-code': { models } },
  defaults: {}
})

interface BridgeOptions {
  readonly models?: ReadonlyArray<typeof OPUS>
  readonly preferences?: ModelPreferences.ModelPreferences
  readonly status?: (typeof AdapterStatusSnapshot.Encoded)['status']
  readonly refusal?: string
  readonly pickedFile?: string | null
}

const installBridge = (options: BridgeOptions = {}) => {
  let publishPreferences: (snapshot: unknown) => void = () => {}
  const followed: Record<string, unknown> = {
    FollowModels: catalog(options.models ?? [OPUS, HAIKU]),
    FollowAdapterStatus: { revision: 1, status: options.status ?? ready(minutesAgo(1)) },
    FollowModelPreferences: {
      revision: 1,
      preferences: options.preferences ?? EMPTY_MODEL_PREFERENCES
    }
  }
  const adapter = {
    checkHealth: vi.fn(),
    setInstallPath: vi.fn(),
    setModelPreference: vi.fn(),
    setDefaults: vi.fn()
  }
  const succeeded = { _tag: 'Success', value: null }
  const calls = new Map<string, (payload: Record<string, unknown>) => unknown>([
    ['CheckAdapterHealth', ({ adapter: id }) => adapter.checkHealth(id)],
    ['SetInstallPath', ({ adapter: id, path }) => adapter.setInstallPath(id, path)],
    ['SetAgentDefaults', ({ defaults }) => adapter.setDefaults(defaults)],
    [
      'SetModelPreference',
      ({ adapter: id, model, preference }) => adapter.setModelPreference(id, model, preference)
    ]
  ])
  Object.assign(window, {
    dia: {
      plugins: {
        callWhenServed: (plugin: string, tag: string, payload: unknown) =>
          window.dia.plugins.call(plugin, tag, payload),
        call: async (plugin: string, tag: string, payload: Record<string, unknown>) => {
          calls.get(tag)?.(payload)
          return tag === 'SetModelPreference' && options.refusal !== undefined
            ? {
                _tag: 'Failure',
                error: {
                  _tag: 'PluginCallFailed',
                  plugin,
                  tag,
                  error: { _tag: 'LastVisibleModel', message: options.refusal }
                }
              }
            : succeeded
        },
        subscribe: (
          _plugin: string,
          tag: string,
          _payload: unknown,
          onValue: (value: unknown) => void
        ) => {
          if (tag === 'FollowModelPreferences') publishPreferences = onValue
          queueMicrotask(() => onValue(followed[tag]))
          return () => undefined
        },
        onStatusChanged: () => () => undefined
      },
      pickFile: vi.fn(async () => options.pickedFile ?? null)
    }
  })
  return { adapter, publishPreferences: (snapshot: unknown) => publishPreferences(snapshot) }
}

const renderTab = (tab: ReactNode) => render(<TooltipProvider>{tab}</TooltipProvider>)

const renderModels = () => renderTab(<ClaudeCodeModels />)

const renderOverview = () => renderTab(<ClaudeCodeOverview />)

const renderStatusLine = () => renderTab(<ClaudeCodeHealthLabel />)

beforeEach(async () => {
  await provideAgentAdaptersUi(makeAgentAdaptersUi())
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

const rowsUnder = (heading: string) =>
  within(screen.getByRole('heading', { name: heading }).parentElement as HTMLElement)
    .getAllByRole('listitem')
    .map((row) => row.getAttribute('aria-label'))

describe('ClaudeCodeModels defaults', () => {
  it('stores the chosen default model as a selection on dia-claude-code', async () => {
    const bridge = installBridge()
    renderModels()

    fireEvent.click(await screen.findByRole('combobox', { name: 'Model' }))
    const haiku = await screen.findByRole('option', { name: 'Haiku' })
    fireEvent.pointerDown(haiku)
    fireEvent.pointerUp(haiku)
    fireEvent.mouseUp(haiku)
    fireEvent.click(haiku)

    await waitFor(() => expect(bridge.adapter.setDefaults).toHaveBeenCalled())
    expect(bridge.adapter.setDefaults).toHaveBeenCalledWith({
      selection: { backend: 'dia-claude-code', model: 'haiku' }
    })
  })
})

describe('ClaudeCodeModels sections', () => {
  it('lists favourites under Favourites and the rest under Other models', async () => {
    installBridge({ preferences: onClaudeCode({ haiku: 'favourite' }) })
    renderModels()

    await screen.findByRole('heading', { name: 'Favourites' })

    expect({ favourites: rowsUnder('Favourites'), others: rowsUnder('Other models') }).toEqual({
      favourites: ['Haiku'],
      others: ['Opus']
    })
  })

  it('orders favourites by when they were starred', async () => {
    installBridge({
      preferences: onClaudeCode({ haiku: 'favourite', opus: 'favourite' })
    })
    renderModels()

    await screen.findByRole('heading', { name: 'Favourites' })

    expect(rowsUnder('Favourites')).toEqual(['Haiku', 'Opus'])
  })

  it('keeps hidden models in a collapsed Hidden section', async () => {
    installBridge({ preferences: onClaudeCode({ haiku: 'hidden' }) })
    renderModels()

    const toggle = await screen.findByRole('button', { name: 'Hidden (1)' })

    expect({
      expanded: toggle.getAttribute('aria-expanded'),
      haikuRow: screen.queryByRole('listitem', { name: 'Haiku' })
    }).toEqual({ expanded: 'false', haikuRow: null })
  })

  it('shows hidden models when the Hidden section is opened', async () => {
    installBridge({ preferences: onClaudeCode({ haiku: 'hidden' }) })
    renderModels()

    fireEvent.click(await screen.findByRole('button', { name: 'Hidden (1)' }))

    expect(screen.getByRole('listitem', { name: 'Haiku' })).toBeTruthy()
  })

  it('closes the Hidden section once its last model is unhidden', async () => {
    const bridge = installBridge({ preferences: onClaudeCode({ haiku: 'hidden' }) })
    renderModels()
    fireEvent.click(await screen.findByRole('button', { name: 'Hidden (1)' }))
    const publish = bridge.publishPreferences

    act(() => publish({ revision: 2, preferences: EMPTY_MODEL_PREFERENCES }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hidden (1)' })).toBeNull())
    act(() => publish({ revision: 3, preferences: onClaudeCode({ haiku: 'hidden' }) }))

    const reopened = await screen.findByRole('button', { name: 'Hidden (1)' })
    expect(reopened.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('ClaudeCodeModels toggles', () => {
  it('marks a model favourite from its star toggle', async () => {
    const bridge = installBridge()
    renderModels()

    fireEvent.click(await screen.findByRole('button', { name: 'Favourite Haiku' }))

    expect(bridge.adapter.setModelPreference).toHaveBeenCalledWith(
      'dia-claude-code',
      'haiku',
      'favourite'
    )
  })

  it('clears a favourite when its pressed star is toggled', async () => {
    const bridge = installBridge({ preferences: onClaudeCode({ opus: 'favourite' }) })
    renderModels()

    const star = await screen.findByRole('button', { name: 'Favourite Opus' })
    await waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(star)

    expect(bridge.adapter.setModelPreference).toHaveBeenCalledWith('dia-claude-code', 'opus', null)
  })

  it('refuses to hide the last visible model from its toggle', async () => {
    const bridge = installBridge({ preferences: onClaudeCode({ opus: 'hidden' }) })
    renderModels()

    const hide = await screen.findByRole('button', { name: 'Hide Haiku' })
    await waitFor(() => expect(hide.getAttribute('aria-disabled')).toBe('true'))
    fireEvent.click(hide)

    expect(bridge.adapter.setModelPreference).not.toHaveBeenCalled()
  })

  it('favourites the focused model on F and hides it on H', async () => {
    const bridge = installBridge()
    renderModels()
    const row = (await screen.findByRole('button', { name: 'Hide Haiku' })).closest('li')
    if (row === null) throw new Error('model row not found')

    fireEvent.keyDown(row, { key: 'f' })
    fireEvent.keyDown(row, { key: 'h' })

    expect(bridge.adapter.setModelPreference.mock.calls).toEqual([
      ['dia-claude-code', 'haiku', 'favourite'],
      ['dia-claude-code', 'haiku', 'hidden']
    ])
  })

  it('moves focus to the next model on ArrowDown', async () => {
    installBridge()
    renderModels()
    const first = (await screen.findByRole('button', { name: 'Hide Opus' })).closest('li')
    first?.focus()

    fireEvent.keyDown(first as HTMLElement, { key: 'ArrowDown' })

    expect(document.activeElement?.getAttribute('data-model')).toBe('haiku')
  })

  it('keeps a favourite that left the list as no longer offered, with Remove clearing it', async () => {
    const bridge = installBridge({
      preferences: onClaudeCode({ 'claude-3-opus': 'favourite' })
    })
    renderModels()

    expect(await screen.findByText('No longer offered')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(bridge.adapter.setModelPreference).toHaveBeenCalledWith(
      'dia-claude-code',
      'claude-3-opus',
      null
    )
  })

  it('shows why the Host refused a preference change', async () => {
    installBridge({ refusal: 'Models cannot be hidden until the model list has loaded' })
    renderModels()

    fireEvent.click(await screen.findByRole('button', { name: 'Hide Haiku' }))

    expect(
      await screen.findByText('Models cannot be hidden until the model list has loaded')
    ).toBeTruthy()
  })
})

describe('ClaudeCodeOverview health', () => {
  it('stores the executable the user picks', async () => {
    const bridge = installBridge({ pickedFile: 'D:/tools/claude.exe' })
    renderOverview()

    fireEvent.click(await screen.findByRole('button', { name: 'Change' }))

    await waitFor(() =>
      expect(bridge.adapter.setInstallPath).toHaveBeenCalledWith(
        'dia-claude-code',
        'D:/tools/claude.exe'
      )
    )
  })

  it('says PATH was searched, not that an executable was found there, when none was found', async () => {
    installBridge({
      status: {
        health: { _tag: 'HealthNotInstalled', checkedAt: minutesAgo(1) },
        checking: false,
        installPathOverride: null
      }
    })
    renderOverview()

    expect(await screen.findByText('Not found')).toBeTruthy()
    expect(screen.getByText('Searched PATH')).toBeTruthy()
    expect(screen.queryByText('Found on PATH')).toBeNull()
  })

  it('clears a chosen executable from Use PATH', async () => {
    const bridge = installBridge({
      status: { ...ready(minutesAgo(1)), installPathOverride: 'D:/tools/claude.exe' }
    })
    renderOverview()

    fireEvent.click(await screen.findByRole('button', { name: 'Use PATH' }))

    expect(bridge.adapter.setInstallPath).toHaveBeenCalledWith('dia-claude-code', null)
  })

  it('re-checks the install from the status line when the last check is over five minutes old', async () => {
    const bridge = installBridge({ status: ready(minutesAgo(6)) })
    renderStatusLine()

    await waitFor(() => expect(bridge.adapter.checkHealth).toHaveBeenCalledTimes(1))
  })

  it('does not re-check on open when the last check is recent', async () => {
    const bridge = installBridge({ status: ready(minutesAgo(4)) })
    renderStatusLine()

    await screen.findByText('Ready')
    expect(bridge.adapter.checkHealth).not.toHaveBeenCalled()
  })

  it('does not re-check on open while the startup check has not finished', async () => {
    const bridge = installBridge({
      status: { health: { _tag: 'HealthNotChecked' }, checking: true, installPathOverride: null }
    })
    renderStatusLine()

    await screen.findByText('Checking…')
    expect(bridge.adapter.checkHealth).not.toHaveBeenCalled()
  })
})
