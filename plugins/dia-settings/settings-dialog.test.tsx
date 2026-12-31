// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, TooltipProvider } from '@dia/renderer-plugin'
import {
  type SettingsGroup,
  type SettingsPageProps,
  SettingsPagesSlot
} from '@dia-plugin/dia-settings/slots'
import { type SettingsLocation, type SettingsUi, SettingsUiKey } from '@dia-plugin/dia-settings/ui'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Effect } from 'effect'
import { BlocksIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import chat from '../dia-chat/renderer'
import claudeCodeSettings from '../dia-claude-code-settings/renderer'
import settings from './renderer'
import { SettingsDialog } from './settings-dialog'

const theme = vi.hoisted(() => ({ setTheme: vi.fn() }))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  useTheme: () => ({ theme: 'system', setTheme: theme.setTheme })
}))
vi.mock('./plugin-settings', () => ({ PluginSettings: () => <div>Plugin list</div> }))

function SectionedPage({ requestedSection, onSectionShown }: SettingsPageProps) {
  return (
    <div>
      <p>Adapters page showing {requestedSection ?? 'nothing'}</p>
      <button
        type="button"
        onClick={() => onSectionShown({ id: 'claude-code', label: 'Claude Code' })}
      >
        Show Claude Code
      </button>
    </div>
  )
}

const BrokenPage = (): never => {
  throw new Error('meta repo state is missing')
}

const addsPage =
  (
    id: string,
    order: number,
    label: string,
    component: ComponentType<SettingsPageProps>,
    group?: string
  ): PluginSetup<PluginServices> =>
  (ctx) =>
    addEntry(ctx, SettingsPagesSlot, {
      id,
      order,
      label,
      icon: BlocksIcon,
      component,
      ...(group === undefined ? {} : { group: group as SettingsGroup })
    })

const MetaPage = () => <div>Meta repo page</div>

let settingsUi: SettingsUi

const readsSettingsUi: PluginSetup<PluginServices> = (ctx) =>
  ctx.whenProvided([SettingsUiKey], (services) =>
    Effect.sync(() => {
      settingsUi = services.settingsUi
    })
  )

const startWithPages = (extra: Record<string, PluginSetup<PluginServices>> = {}) =>
  act(() =>
    startRendererRegistry({
      reader: readsSettingsUi,
      'dia-settings': settings,
      'dia-agent-adapters': addsPage('adapters', 20, 'Adapters', SectionedPage, 'agents'),
      'dia-meta': addsPage('meta', 40, 'Meta repo', MetaPage, 'plugins'),
      ...extra
    })
  )

const installBridge = () => {
  const bridge = {
    storedSettings: vi.fn(async () => ({})),
    plugins: {
      callWhenServed: vi.fn(async (_plugin: string, tag: string, _payload: unknown) => ({
        _tag: 'Success' as const,
        value: tag === 'GetUsageLimitResume' ? 'automatic' : null
      }))
    }
  }
  Object.assign(window, { dia: bridge })
  return bridge
}

const renderDialog = async (extra?: Record<string, PluginSetup<PluginServices>>) => {
  const bridge = installBridge()
  const registry = await startWithPages(extra)
  render(
    <TooltipProvider>
      <SettingsDialog />
    </TooltipProvider>
  )
  return { bridge, registry }
}

const unload = (registry: PluginRegistry, name: string) => Effect.runPromise(registry.unload(name))

const open = (location?: SettingsLocation) => act(() => settingsUi.open(location))

const breadcrumb = () =>
  within(screen.getByRole('navigation', { name: 'breadcrumb' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

const rowLabels = () =>
  within(screen.getByRole('region', { name: 'Settings page' }))
    .getAllByRole('group')
    .map((group) => group.getAttribute('aria-label'))

const NAV_GROUP_LABELS = /^(App|Agents|Projects|Plugins)$/

const navGroups = () =>
  screen.getAllByRole('list', { name: NAV_GROUP_LABELS }).map((list) => [
    list.getAttribute('aria-labelledby') === null
      ? null
      : document.getElementById(list.getAttribute('aria-labelledby') ?? '')?.textContent,
    within(list)
      .getAllByRole('button')
      .map((item) => item.textContent)
  ])

const navItems = () => navGroups().flatMap(([, items]) => items as ReadonlyArray<string>)

beforeEach(() => {
  theme.setTheme.mockClear()
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
  vi.restoreAllMocks()
})

describe('SettingsDialog navigation', () => {
  it('stays closed until the settings service opens it', async () => {
    await renderDialog()

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes when the settings service closes it', async () => {
    await renderDialog()
    await open()

    await act(async () => settingsUi.close())

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists the pages under their nav groups and starts on the first', async () => {
    await renderDialog()
    await open()

    expect([navGroups(), breadcrumb()]).toEqual([
      [
        ['App', ['General']],
        ['Agents', ['Adapters']],
        ['Plugins', ['Plugins', 'Meta repo']]
      ],
      ['Settings', 'General']
    ])
  })

  it('shows a page that names no group under Plugins', async () => {
    await renderDialog({ org: addsPage('org', 50, 'Org', MetaPage) })
    await open()

    expect(navGroups().at(-1)).toEqual(['Plugins', ['Plugins', 'Meta repo', 'Org']])
  })

  it('shows a page that names an unknown group under Plugins', async () => {
    await renderDialog({ org: addsPage('org', 50, 'Org', MetaPage, 'billing') })
    await open()

    expect(navGroups().at(-1)).toEqual(['Plugins', ['Plugins', 'Meta repo', 'Org']])
  })

  it('starts on the first page the nav shows, not the page with the lowest order', async () => {
    await renderDialog({ early: addsPage('early', 1, 'Early', MetaPage, 'projects') })
    await open()

    expect([navGroups().map(([label]) => label), breadcrumb()]).toEqual([
      ['App', 'Agents', 'Projects', 'Plugins'],
      ['Settings', 'General']
    ])
  })

  it('shows the selected page and updates the breadcrumb', async () => {
    await renderDialog()
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))

    expect([screen.getByText('Plugin list').textContent, breadcrumb()]).toEqual([
      'Plugin list',
      ['Settings', 'Plugins']
    ])
  })

  it('reopens on the page last viewed', async () => {
    await renderDialog()
    await open({ plugin: 'dia-settings', id: 'plugins' })

    fireEvent.keyDown(document, { key: 'Escape' })
    await open()

    expect(screen.getByText('Plugin list')).toBeTruthy()
  })

  it('opens the first page when the location names no page', async () => {
    await renderDialog()

    await open({ plugin: 'removed', id: 'gone' })

    expect(breadcrumb()).toEqual(['Settings', 'General'])
  })
})

describe('SettingsDialog sections', () => {
  it('passes the requested section to the page', async () => {
    await renderDialog()

    await open({ plugin: 'dia-agent-adapters', id: 'adapters', section: 'other-adapter' })

    expect(screen.getByText('Adapters page showing other-adapter')).toBeTruthy()
  })

  it('shows the section the page reports as the last breadcrumb', async () => {
    await renderDialog()
    await open({ plugin: 'dia-agent-adapters', id: 'adapters' })

    fireEvent.click(screen.getByRole('button', { name: 'Show Claude Code' }))

    expect(breadcrumb()).toEqual(['Settings', 'Adapters', 'Claude Code'])
  })

  it('does not show one page section on another page', async () => {
    await renderDialog()
    await open({ plugin: 'dia-agent-adapters', id: 'adapters' })
    fireEvent.click(screen.getByRole('button', { name: 'Show Claude Code' }))

    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))

    expect(breadcrumb()).toEqual(['Settings', 'Plugins'])
  })
})

describe('SettingsDialog General page', () => {
  const renderGeneral = () =>
    renderDialog({ 'dia-chat': chat, 'dia-claude-code-settings': claudeCodeSettings })

  it('changes the theme', async () => {
    await renderGeneral()
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))

    expect(theme.setTheme).toHaveBeenCalledWith('dark')
  })

  it('shows its rows in order', async () => {
    await renderGeneral()
    await open()

    expect(rowLabels()).toEqual([
      'Theme',
      'Send mode',
      'When the usage limit resets',
      'Transcript width'
    ])
  })

  it('drops the rows of dia-chat when it unloads', async () => {
    const { registry } = await renderGeneral()
    await open()

    await act(() => unload(registry, 'dia-chat'))

    expect(rowLabels()).toEqual(['Theme', 'When the usage limit resets'])
  })

  it('changes the send mode', async () => {
    await renderGeneral()
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Steer' }))

    expect(localStorage.getItem('dia.sendMode')).toBe('steer')
  })

  it('changes the transcript width', async () => {
    await renderGeneral()
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Wide' }))

    expect(localStorage.getItem('dia.transcriptWidth')).toBe('wide')
  })

  it('changes what happens when the usage limit resets', async () => {
    const { bridge } = await renderGeneral()
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Wait for me' }))

    await vi.waitFor(() =>
      expect(bridge.plugins.callWhenServed).toHaveBeenCalledWith(
        'dia-runs',
        'SetUsageLimitResume',
        { mode: 'manual' }
      )
    )
  })
})

describe('SettingsPagesSlot', () => {
  it('lists a page another plugin adds until that plugin unloads', async () => {
    const { registry } = await renderDialog({
      org: addsPage('org', 50, 'Org', MetaPage)
    })
    await open()
    const whileLoaded = navItems()

    await act(() => unload(registry, 'org'))

    expect([whileLoaded, navItems()]).toEqual([
      ['General', 'Adapters', 'Plugins', 'Meta repo', 'Org'],
      ['General', 'Adapters', 'Plugins', 'Meta repo']
    ])
  })

  it('shows that a page failed while the other pages keep working', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderDialog({ broken: addsPage('broken', 50, 'Broken', BrokenPage) })
    await open({ plugin: 'broken', id: 'broken' })
    const failed = screen.getByText('The broken plugin failed to show this').textContent

    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))

    expect([failed, screen.getByText('Plugin list').textContent]).toEqual([
      'The broken plugin failed to show this',
      'Plugin list'
    ])
  })
})
