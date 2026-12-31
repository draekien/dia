// @vitest-environment jsdom
// @effect-diagnostics newPromise:off -- the test holds the plugin list open with a Promise that never resolves.
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, TooltipProvider } from '@dia/renderer-plugin'
import { AdapterPanelsSlot } from '@dia-plugin/dia-agent-adapters/slots'
import type { SettingsSection } from '@dia-plugin/dia-settings/slots'
import { PluginListKey, SettingsUiKey } from '@dia-plugin/dia-settings/ui'
import { RegistryProvider } from '@effect/atom-react'
import type { PluginInfo } from '@shared/plugin/manifest'
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutAtoms,
  screen,
  waitFor
} from '@testing-library/react'
import { Effect } from 'effect'
import type { ReactElement } from 'react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { pluginListAtom } from '../dia-settings/plugin-list-atom'
import { AdapterSettings } from './adapter-settings'
import adapters from './renderer'

const openSettings = vi.fn()

const render = (ui: ReactElement) => renderWithoutAtoms(ui, { wrapper: RegistryProvider })

const info = (name: string, overrides: Partial<PluginInfo> = {}): PluginInfo => ({
  name,
  category: 'adapter',
  origin: 'default',
  root: `plugins/${name}`,
  status: { _tag: 'Loaded' },
  memoryBytes: 0,
  provides: [],
  ...overrides
})

const CLAUDE_CODE = info('claude-code')
const OTHER_ADAPTER = info('other-adapter', { status: { _tag: 'Failed', message: 'boom' } })

const claudeCodePanel: PluginSetup<PluginServices> = (ctx) =>
  addEntry(ctx, AdapterPanelsSlot, {
    id: 'claude-code',
    order: 10,
    label: 'Claude Code',
    statusLine: () => <span>Ready</span>,
    tabs: [
      { id: 'overview', label: 'Overview', component: () => <div>Install health</div> },
      { id: 'models', label: 'Models', component: () => <div>Model list</div> }
    ]
  })

const settingsPlugin: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* ctx.provide(PluginListKey, { plugins: pluginListAtom })
    yield* ctx.provide(SettingsUiKey, { open: openSettings, close: () => {} })
  })

const startPage = () =>
  startRendererRegistry({
    adapters,
    'claude-code-settings': claudeCodePanel,
    'dia-settings': settingsPlugin
  })

const pickAdapter = async (name: RegExp) => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Adapter' }))
  const option = await screen.findByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.pointerUp(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}

const installBridge = (list: Promise<ReadonlyArray<PluginInfo>>) => {
  const bridge = {
    plugins: {
      list: vi.fn(() => list),
      onStatusChanged: vi.fn((_listener: () => void) => () => undefined)
    }
  }
  Object.assign(window, { dia: bridge })
  return bridge
}

const reported: { section: SettingsSection | undefined } = { section: undefined }

function SettingsDialogStandIn({ requested }: { readonly requested: string | undefined }) {
  const [requestedSection, setRequested] = useState(requested)
  const [shown, setShown] = useState<SettingsSection | undefined>(undefined)
  return (
    <AdapterSettings
      requestedSection={requestedSection}
      lastSection={shown?.id}
      onSectionShown={(section) => {
        reported.section = section
        setShown(section)
        setRequested(section?.id)
      }}
    />
  )
}

const renderPage = async (
  list: Promise<ReadonlyArray<PluginInfo>>,
  requested: string | undefined
) => {
  const bridge = installBridge(list)
  await act(startPage)
  const view = render(
    <TooltipProvider>
      <SettingsDialogStandIn requested={requested} />
    </TooltipProvider>
  )
  return { bridge, view }
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
  reported.section = undefined
  openSettings.mockClear()
})

describe('AdapterSettings', () => {
  it('shows the requested adapter with its status line and the first tab of its panel', async () => {
    await renderPage(
      Promise.resolve([CLAUDE_CODE, OTHER_ADAPTER, info('chat', { category: 'feature' })]),
      'claude-code'
    )

    await screen.findByText('Install health')

    expect([
      screen.getByRole('combobox', { name: 'Adapter' }).textContent,
      screen.getByText('Ready').textContent,
      screen.getAllByRole('tab').map((tab) => [tab.textContent, tab.getAttribute('aria-selected')]),
      screen.queryByText('Model list')
    ]).toEqual([
      expect.stringContaining('Claude Code'),
      'Ready',
      [
        ['Overview', 'true'],
        ['Models', 'false']
      ],
      null
    ])
  })

  it('shows the content of the clicked tab only', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE]), 'claude-code')

    fireEvent.click(await screen.findByRole('tab', { name: 'Models' }))

    expect([
      (await screen.findByText('Model list')).textContent,
      screen.queryByText('Install health')
    ]).toEqual(['Model list', null])
  })

  it('shows the first tab again after another adapter was chosen', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE, OTHER_ADAPTER]), 'claude-code')
    fireEvent.click(await screen.findByRole('tab', { name: 'Models' }))

    await pickAdapter(/other-adapter/)
    await screen.findByText('This adapter has no settings.')
    await pickAdapter(/Claude Code/)

    expect((await screen.findByText('Install health')).textContent).toBe('Install health')
  })

  it('opens the tab named after the adapter in the requested section', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE]), 'claude-code/models')

    expect((await screen.findByText('Model list')).textContent).toBe('Model list')
    expect(screen.queryByText('Install health')).toBeNull()
  })

  it('reports the chosen tab, so the dialog can show it again', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE]), 'claude-code')

    fireEvent.click(await screen.findByRole('tab', { name: 'Models' }))

    expect(reported.section).toEqual({ id: 'claude-code/models', label: 'Claude Code' })
  })

  it('reports the adapter it shows with its panel label', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE]), 'claude-code')
    await screen.findByText('Install health')

    expect(reported.section).toEqual({ id: 'claude-code', label: 'Claude Code' })
  })

  it('selects the first adapter when none is requested', async () => {
    await renderPage(Promise.resolve([OTHER_ADAPTER, CLAUDE_CODE]), undefined)

    expect(await screen.findByText('This adapter has no settings.')).toBeTruthy()
  })

  it('shows a chosen adapter, its plugin status and that it has no settings', async () => {
    await renderPage(Promise.resolve([CLAUDE_CODE, OTHER_ADAPTER]), 'claude-code')
    await waitFor(() => expect(reported.section?.id).toBe('claude-code'))

    await pickAdapter(/other-adapter/)

    expect([
      (await screen.findByText('This adapter has no settings.')).textContent,
      screen.getByText('Failed to load').textContent,
      screen.queryByRole('tab'),
      screen.queryByText('Install health')
    ]).toEqual(['This adapter has no settings.', 'Failed to load', null, null])
  })

  it('falls back to the adapter last shown when the requested one is not loaded', async () => {
    installBridge(Promise.resolve([CLAUDE_CODE, OTHER_ADAPTER]))
    await act(startPage)

    render(
      <TooltipProvider>
        <AdapterSettings
          requestedSection="missing"
          lastSection="other-adapter"
          onSectionShown={() => {}}
        />
      </TooltipProvider>
    )

    expect(await screen.findByText('This adapter has no settings.')).toBeTruthy()
  })

  it('reports no section once the adapter it showed is no longer loaded', async () => {
    const { bridge } = await renderPage(Promise.resolve([CLAUDE_CODE]), 'claude-code')
    await screen.findByText('Install health')
    const notifyStatusChanged = bridge.plugins.onStatusChanged.mock.calls[0]?.[0]

    bridge.plugins.list.mockImplementation(() => Promise.resolve([]))
    await act(async () => notifyStatusChanged?.())

    expect([
      (await screen.findByText('No adapter plugin is installed')).textContent,
      reported.section
    ]).toEqual(['No adapter plugin is installed', undefined])
  })

  it('shows a loading placeholder and reports nothing while the plugin list loads', async () => {
    await renderPage(new Promise(() => {}), 'claude-code')

    expect([
      screen.getByLabelText('Loading adapters').getAttribute('aria-busy'),
      reported.section
    ]).toEqual(['true', undefined])
  })

  it('says no adapter plugin is installed and opens the Plugins page', async () => {
    await renderPage(Promise.resolve([info('chat', { category: 'feature' })]), undefined)

    fireEvent.click(await screen.findByRole('button', { name: 'Open Plugins' }))

    expect(openSettings).toHaveBeenCalledWith({ plugin: 'dia-settings', id: 'plugins' })
  })
})
