// @vitest-environment jsdom

import { declareList, PluginFailed, useList, useServiceAtom } from '@dia/renderer-plugin'
import { WindowStatusSlot } from '@dia-plugin/dia-layout/slots'
import { RegistryProvider } from '@effect/atom-react'
import type { PluginInfo } from '@shared/plugin/manifest'
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithoutAtoms,
  screen
} from '@testing-library/react'
import { Effect } from 'effect'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import settings from './renderer'
import { OPEN_SETTINGS_EVENT } from './settings-ui'
import { PluginListKey, type SettingsLocation } from './ui'

const render = (ui: ReactElement) => renderWithoutAtoms(ui, { wrapper: RegistryProvider })

const loading: PluginInfo = {
  name: 'dia-git',
  category: 'feature',
  origin: 'default',
  root: 'plugins/dia-git',
  status: { _tag: 'Loading' },
  memoryBytes: 0,
  provides: []
}

const installBridge = () => {
  Object.assign(window, {
    dia: {
      plugins: {
        list: vi.fn(async () => [loading]),
        onStatusChanged: () => () => {}
      }
    }
  })
}

const startSettings = () => {
  installBridge()
  return startRendererRegistry({
    'dia-layout': (ctx) => declareList(ctx, WindowStatusSlot),
    'dia-settings': settings
  })
}

const failedCard = <PluginFailed plugin="meta" error={new Error('boom')} onRetry={() => {}} />

function WindowStatusItems() {
  return useList(WindowStatusSlot).map((entry) => <entry.component key={entry.id} />)
}

function ListedNames() {
  const plugins = useServiceAtom(PluginListKey, (list) => list.plugins, undefined)
  return <p>{plugins?.map((plugin) => plugin.name).join(', ')}</p>
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('the dia-settings renderer entry', () => {
  it('provides the plugin list to other plugins', async () => {
    await startSettings()

    render(<ListedNames />)

    expect(await screen.findByText('dia-git')).toBeTruthy()
  })

  it('adds the plugin load indicator to the window status, before the update indicator', async () => {
    await startSettings()

    render(<WindowStatusItems />)

    expect(await screen.findByText('Loading plugins 0 of 1')).toBeTruthy()
  })

  it('adds Open Plugins to a failed plugin card, opening the Plugins page', async () => {
    const opened: Array<SettingsLocation | undefined> = []
    const listener = (event: Event) =>
      opened.push((event as CustomEvent<SettingsLocation | undefined>).detail)
    window.addEventListener(OPEN_SETTINGS_EVENT, listener)
    try {
      await startSettings()
      render(failedCard)

      fireEvent.click(screen.getByRole('button', { name: 'Open Plugins' }))
    } finally {
      window.removeEventListener(OPEN_SETTINGS_EVENT, listener)
    }

    expect(opened).toEqual([{ plugin: 'dia-settings', id: 'plugins' }])
  })

  it('takes Open Plugins off the card again when it unloads', async () => {
    const registry = await startSettings()
    render(failedCard)

    await act(() => Effect.runPromise(registry.unload('dia-settings')))

    expect(screen.queryByRole('button', { name: 'Open Plugins' })).toBeNull()
  })
})
