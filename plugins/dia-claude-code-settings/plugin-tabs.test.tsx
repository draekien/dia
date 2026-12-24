// @vitest-environment jsdom

import type { ClaudePluginChange, ClaudePluginInventory } from '@dia-plugin/dia-claude-code/calls'
import { RegistryProvider } from '@effect/atom-react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Deferred, Effect } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeCodeMarketplaces } from './marketplaces-tab'
import { ClaudeCodePlugins } from './plugins-tab'

const installed = (name: string, extra: Record<string, unknown> = {}) => ({
  id: `${name}@acme`,
  name,
  marketplace: 'acme',
  enabled: true,
  scopes: [{ scope: 'user' as const, version: '1.0.0' }] as const,
  errors: [],
  ...extra
})

const INVENTORY: ClaudePluginInventory = {
  installed: [installed('fmt')],
  marketplaces: [{ name: 'acme', origin: 'acme/tools', installedPlugins: ['fmt@acme'] }]
}

const AVAILABLE = [
  { id: 'zeta@acme', name: 'zeta', marketplace: 'acme', description: 'Sorts imports' },
  { id: 'alpha@acme', name: 'alpha', marketplace: 'acme' },
  { id: 'fmt@acme', name: 'fmt', marketplace: 'acme' }
]

type Answer =
  | { readonly _tag: 'Success'; readonly value: unknown }
  | { readonly _tag: 'Failure'; readonly error: unknown }

const changed = (extra: Record<string, unknown> = {}): Answer => ({
  _tag: 'Success',
  value: { _tag: 'Changed', message: 'Done it', ...extra }
})

interface Bridge {
  readonly inventory?: ClaudePluginInventory
  readonly answers?: ReadonlyArray<Answer | Promise<Answer>>
  readonly options?: ReadonlyArray<unknown>
  readonly saved?: Answer | Promise<Answer>
  readonly readOptions?: (plugin: string) => Answer | Promise<Answer> | undefined
  readonly reload?: Promise<Answer>
}

const installBridge = ({
  inventory = INVENTORY,
  answers = [changed()],
  options = [],
  saved = { _tag: 'Success', value: null },
  readOptions,
  reload
}: Bridge = {}) => {
  const saves = vi.fn()
  const reloads = vi.fn()
  const changes: Array<ClaudePluginChange> = []
  const reads = vi.fn()
  const listings = vi.fn()
  const call = vi.fn(async (_plugin: string, tag: string, payload: unknown) => {
    if (tag === 'ReadClaudePlugins') {
      reads(payload)
      return { _tag: 'Success', value: inventory }
    }
    if (tag === 'ReadAvailableClaudePlugins') {
      listings(payload)
      return { _tag: 'Success', value: AVAILABLE }
    }
    if (tag === 'ReadClaudePluginOptions') {
      const { plugin } = payload as { plugin: string }
      return readOptions?.(plugin) ?? { _tag: 'Success', value: options }
    }
    if (tag === 'SaveClaudePluginOptions') {
      saves(payload)
      return saved
    }
    if (tag === 'ReloadClaudeSessions') {
      reloads()
      if (reload !== undefined) return reload
      return { _tag: 'Success', value: { reloaded: 2, failed: 1, pluginErrors: 0 } }
    }
    changes.push((payload as { change: ClaudePluginChange }).change)
    return answers[changes.length - 1] ?? changed()
  })
  Object.assign(window, {
    dia: {
      plugins: { call, onStatusChanged: () => () => {} },
      getWorkspace: async () => ({ projects: [], visibleTab: null }),
      onWorkspaceChanged: () => () => {}
    }
  })
  return { changes, reads, listings, saves, reloads }
}

const later = () => {
  const gate = Deferred.makeUnsafe<Answer>()
  return {
    answer: Effect.runPromise(Deferred.await(gate)),
    give: (answer: Answer) => Effect.runSync(Deferred.succeed(gate, answer))
  }
}

const refused = (message: string): Answer => ({
  _tag: 'Failure',
  error: { _tag: 'PluginCallFailed', error: { _tag: 'ClaudePluginsFailed', message } }
})

const installAlpha = async () => {
  await click('Browse', 'tab')
  await click('Install alpha')
  await click('Install for me in every project (user)', 'menuitem')
}

const show = (tab: ReactNode) => render(<RegistryProvider>{tab}</RegistryProvider>)

const click = async (name: string | RegExp, role = 'button') =>
  fireEvent.click(await screen.findByRole(role, { name }))

afterEach(cleanup)

describe('Plugins tab', () => {
  it('disables an installed plugin at the deciding scope and reads the list again', async () => {
    const { changes, reads } = installBridge()
    show(<ClaudeCodePlugins />)

    await click('Enable fmt', 'switch')

    expect(await screen.findByText('Done it')).toBeDefined()
    expect(changes).toEqual([
      {
        _tag: 'SetEnabled',
        plugin: 'fmt@acme',
        enabled: false,
        where: { _tag: 'DecidingScope' }
      }
    ])
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
  })

  it('uninstalls only after the user confirms', async () => {
    const { changes } = installBridge()
    show(<ClaudeCodePlugins />)

    await click('More actions fmt')
    await click('Uninstall (user)', 'menuitem')

    expect(await screen.findByText(/its saved data is deleted/)).toBeDefined()
    expect(changes).toEqual([])
    await click('Uninstall')
    await waitFor(() =>
      expect(changes).toEqual([
        { _tag: 'Uninstall', plugin: 'fmt@acme', target: { _tag: 'UserTarget' } }
      ])
    )
  })

  it('shows the command a marketplace runs and installs once it is approved', async () => {
    const sha256 = 'b'.repeat(64)
    const { changes } = installBridge({
      answers: [
        {
          _tag: 'Success',
          value: { _tag: 'CommandApprovalNeeded', command: 'my-tool path', sha256 }
        },
        changed()
      ]
    })
    show(<ClaudeCodePlugins />)

    await click('Browse', 'tab')
    await click('Install alpha')
    await click('Install for me in every project (user)', 'menuitem')

    expect(await screen.findByText('my-tool path')).toBeDefined()
    await click('Run command')
    await waitFor(() => expect(changes).toHaveLength(2))
    expect(changes[1]).toEqual({
      _tag: 'Install',
      plugin: 'alpha@acme',
      target: { _tag: 'UserTarget' },
      acceptedCommand: sha256
    })
  })

  it('keeps reporting progress while the approved command runs', async () => {
    installBridge({
      answers: [
        {
          _tag: 'Success',
          value: { _tag: 'CommandApprovalNeeded', command: 'my-tool path', sha256: 'b'.repeat(64) }
        },
        Effect.runPromise(Effect.never)
      ]
    })
    show(<ClaudeCodePlugins />)

    await click('Browse', 'tab')
    await click('Install alpha')
    await click('Install for me in every project (user)', 'menuitem')
    await screen.findByText('my-tool path')
    await click('Run command')

    expect(await screen.findByText('Working on alpha@acme…')).toBeDefined()
  })

  it('frees the controls when the call to the host is rejected', async () => {
    const rejected = Promise.reject<Answer>(new Error('Connection lost'))
    rejected.catch(() => {})
    installBridge({ answers: [rejected] })
    show(<ClaudeCodePlugins />)

    await click('Enable fmt', 'switch')

    expect(await screen.findByText(/Connection lost/)).toBeDefined()
    expect(screen.queryByText('Working on fmt@acme…')).toBeNull()
  })

  it('searches the offered plugins by description and marks installed ones', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    await click('Browse', 'tab')

    expect(await screen.findByText('Installed (user)')).toBeDefined()
    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.querySelector('span span, span')?.textContent)
    ).toEqual(['alpha', 'fmt', 'zeta'])
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search plugins' }), {
      target: { value: 'IMPORTS' }
    })

    await waitFor(() => expect(screen.queryByText('alpha')).toBeNull())
    expect(screen.getByText('zeta')).toBeDefined()
  })

  it('lists what marketplaces offer only for Browse, and again only after they change', async () => {
    const { changes, reads, listings } = installBridge()
    show(<ClaudeCodePlugins />)
    await screen.findByRole('switch', { name: 'Enable fmt' })
    expect(listings).not.toHaveBeenCalled()

    await click('Browse', 'tab')
    await click('Install alpha')
    await click('Install for me in every project (user)', 'menuitem')

    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
    expect([changes.length, listings.mock.calls.length]).toEqual([1, 1])
  })

  it('shows the message of a failed change', async () => {
    const error = { _tag: 'ClaudePluginsFailed', message: 'Plugin not found' }
    installBridge({
      answers: [{ _tag: 'Failure', error: { _tag: 'PluginCallFailed', error } }]
    })
    show(<ClaudeCodePlugins />)

    await click('Enable fmt', 'switch')

    expect(await screen.findByText('Plugin not found')).toBeDefined()
  })

  it.each([
    ['project', 'Commit .claude/settings.json to use this change in worktrees.'],
    [
      'local',
      'Add .claude/settings.local.json to .worktreeinclude to use this change in worktrees.'
    ]
  ])('says what worktrees need after a %s change', async (scope, note) => {
    installBridge({ answers: [changed({ scope })] })
    show(<ClaudeCodePlugins />)

    await click('Enable fmt', 'switch')

    expect(await screen.findByText(note)).toBeDefined()
  })

  it('offers no controls for a managed plugin', async () => {
    installBridge({
      inventory: {
        ...INVENTORY,
        installed: [installed('fmt', { scopes: [{ scope: 'managed', version: '1' }] })]
      }
    })
    show(<ClaudeCodePlugins />)

    const toggle = await screen.findByRole('switch', { name: 'Enable fmt' })

    expect(toggle.getAttribute('aria-disabled') ?? toggle.getAttribute('data-disabled')).not.toBe(
      null
    )
  })
})

describe('Marketplaces tab', () => {
  it('shows the list the Plugins tab read while it reads again', async () => {
    const { reads } = installBridge()
    const view = show(<ClaudeCodePlugins />)
    await screen.findByRole('switch', { name: 'Enable fmt' })

    view.rerender(
      <RegistryProvider>
        <ClaudeCodeMarketplaces />
      </RegistryProvider>
    )

    expect(screen.getByRole('button', { name: 'Remove acme' })).toBeDefined()
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
  })

  it('adds a marketplace at user scope when no project is chosen', async () => {
    const { changes } = installBridge()
    show(<ClaudeCodeMarketplaces />)

    fireEvent.change(await screen.findByRole('textbox', { name: 'Marketplace source' }), {
      target: { value: ' acme/more ' }
    })
    await click('Add marketplace')

    await waitFor(() =>
      expect(changes).toEqual([
        { _tag: 'AddMarketplace', source: 'acme/more', target: { _tag: 'UserTarget' } }
      ])
    )
  })

  it('will not send a source that reads as a flag', async () => {
    installBridge()
    show(<ClaudeCodeMarketplaces />)

    fireEvent.change(await screen.findByRole('textbox', { name: 'Marketplace source' }), {
      target: { value: '--help' }
    })

    expect(screen.getByText('A source cannot start with “-”.')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Add marketplace' })).toHaveProperty('disabled', true)
  })

  it('removes a marketplace after naming the plugins that go with it', async () => {
    const { changes } = installBridge()
    show(<ClaudeCodeMarketplaces />)

    await click('Remove acme')

    expect(await screen.findByText(/uninstalls fmt@acme/)).toBeDefined()
    expect(changes).toEqual([])
    await click('Remove marketplace')
    await waitFor(() => expect(changes).toEqual([{ _tag: 'RemoveMarketplace', name: 'acme' }]))
  })

  it('refreshes a marketplace', async () => {
    const { changes } = installBridge()
    show(<ClaudeCodeMarketplaces />)

    await click('Refresh acme')

    await waitFor(() => expect(changes).toEqual([{ _tag: 'RefreshMarketplace', name: 'acme' }]))
  })
})

const option = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  title: key,
  description: '',
  kind: 'string',
  required: false,
  configured: false,
  secret: { _tag: 'Plain', value: '' },
  ...extra
})

const OPTIONS = [
  option('API URL', { configured: true, secret: { _tag: 'Plain', value: 'https://a.test' } }),
  option('API key', { required: true, secret: { _tag: 'Sensitive' } })
]

const openOptions = async () => {
  await click('More actions fmt')
  await click('Options', 'menuitem')
}

describe('plugin options', () => {
  it('saves only the edited fields', async () => {
    const { saves } = installBridge({ options: OPTIONS })
    show(<ClaudeCodePlugins />)
    await openOptions()

    fireEvent.change(await screen.findByLabelText(/API key/), { target: { value: 'sk-1234' } })
    await click('Save options')

    await waitFor(() =>
      expect(saves).toHaveBeenCalledWith({ plugin: 'fmt@acme', values: { 'API key': 'sk-1234' } })
    )
    expect(await screen.findByText('Saved the options for fmt@acme.')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('never fills a sensitive field and cannot save an unedited form', async () => {
    installBridge({ options: OPTIONS })
    show(<ClaudeCodePlugins />)
    await openOptions()

    const secret = await screen.findByLabelText(/API key/)
    expect(secret).toHaveProperty('type', 'password')
    expect(secret).toHaveProperty('value', '')
    expect(screen.getByLabelText(/API URL/)).toHaveProperty('value', 'https://a.test')
    expect(screen.getByRole('button', { name: 'Save options' })).toHaveProperty('disabled', true)
  })

  it('says when a plugin has no options', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    await openOptions()

    expect(await screen.findByText('This plugin has no options.')).toBeDefined()
  })

  it('keeps the form and shows why a save failed', async () => {
    installBridge({
      options: OPTIONS,
      saved: {
        _tag: 'Failure',
        error: {
          _tag: 'PluginCallFailed',
          error: { _tag: 'ClaudePluginsFailed', message: 'Retries: too high' }
        }
      }
    })
    show(<ClaudeCodePlugins />)
    await openOptions()

    fireEvent.change(await screen.findByLabelText(/API key/), { target: { value: 'sk-1234' } })
    await click('Save options')

    expect(await screen.findByText('Retries: too high')).toBeDefined()
    expect(screen.getByLabelText(/API key/)).toHaveProperty('value', 'sk-1234')
  })

  it('opens the form after an install that leaves a required option unset', async () => {
    installBridge({ options: OPTIONS })
    show(<ClaudeCodePlugins />)

    await click('Browse', 'tab')
    await click('Install alpha')
    await click('Install for me in every project (user)', 'menuitem')

    expect(await screen.findByRole('dialog')).toBeDefined()
    expect(await screen.findByLabelText(/API key/)).toBeDefined()
  })
})

describe('reloading running threads', () => {
  it('is offered after a change and reports what was reloaded', async () => {
    const { reloads } = installBridge()
    show(<ClaudeCodePlugins />)
    await screen.findByRole('switch', { name: 'Enable fmt' })
    expect(screen.queryByRole('button', { name: 'Reload running threads' })).toBeNull()

    await click('Enable fmt', 'switch')
    await click('Reload running threads')

    expect(await screen.findByText(/Reloaded 2 threads\. 1 did not reload\./)).toBeDefined()
    expect(reloads).toHaveBeenCalledTimes(1)
  })
})

describe('results that arrive late', () => {
  it('reports a save that fails after its form was closed', async () => {
    const save = later()
    installBridge({ options: OPTIONS, saved: save.answer })
    show(<ClaudeCodePlugins />)
    await openOptions()
    fireEvent.change(await screen.findByLabelText(/API key/), { target: { value: 'sk-1234' } })
    await click('Save options')
    await click('Cancel')

    save.give(refused('Retries: too high'))

    expect(
      await screen.findByText('Could not save the options for fmt@acme. Retries: too high')
    ).toBeDefined()
  })

  it('offers the reload again when something changed while it ran', async () => {
    const reload = later()
    const { changes } = installBridge({ reload: reload.answer })
    show(<ClaudeCodePlugins />)
    await click('Enable fmt', 'switch')
    await click('Reload running threads')
    await click('Enable fmt', 'switch')
    await waitFor(() => expect(changes).toHaveLength(2))
    await screen.findByText('Done it')

    reload.give({ _tag: 'Success', value: { reloaded: 1, failed: 0, pluginErrors: 0 } })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Reload running threads' })).toHaveProperty(
        'disabled',
        false
      )
    )
    expect(screen.queryByText(/Reloaded 1 thread/)).toBeNull()
  })

  it('leaves an open options form alone when an install then asks for another', async () => {
    const afterInstall = later()
    installBridge({
      readOptions: (plugin) => (plugin === 'alpha@acme' ? afterInstall.answer : undefined),
      options: OPTIONS
    })
    show(<ClaudeCodePlugins />)
    await installAlpha()
    await screen.findByText('Done it')
    await click('Installed', 'tab')
    await openOptions()
    await screen.findByText('Options for fmt@acme')

    afterInstall.give({ _tag: 'Success', value: OPTIONS })
    await Effect.runPromise(Effect.sleep('50 millis'))

    expect(screen.getByText('Options for fmt@acme')).toBeDefined()
  })

  it('says when the options of an installed plugin could not be checked', async () => {
    installBridge({ readOptions: () => refused('timed out') })
    show(<ClaudeCodePlugins />)

    await installAlpha()

    expect(
      await screen.findByText('Done it Could not check whether alpha@acme needs options.')
    ).toBeDefined()
  })
})

const rowOf = async (text: string | RegExp) =>
  (await screen.findByText(text)).closest<HTMLElement>('[data-slot="list-row"]')

const focusFirstRow = async (name: string) => {
  const row = await rowOf(name)
  const link = row?.querySelector<HTMLElement>('[data-slot="list-row-link"]')
  if (!link) throw new Error(`No list row for ${name}`)
  act(() => link.focus())
  return link
}

const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key })

const focused = (role: string, name: string) =>
  expect(document.activeElement).toBe(screen.getByRole(role, { name }))

const BROKEN = {
  ...INVENTORY,
  installed: [installed('fmt', { errors: ['Hook load failed'] }), installed('lint')]
}

describe('rows', () => {
  it('shows a plugin error inside its row', async () => {
    installBridge({ inventory: BROKEN })
    show(<ClaudeCodePlugins />)

    expect((await rowOf('Hook load failed'))?.textContent).toContain('fmt')
  })

  it('shows a description inside its row', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    await click('Browse', 'tab')

    expect((await rowOf('Sorts imports'))?.textContent).toContain('zeta')
  })

  it('shows a marketplace origin inside its row', async () => {
    installBridge()
    show(<ClaudeCodeMarketplaces />)

    expect((await rowOf('acme/tools'))?.textContent).toContain('1 installed')
  })

  it('moves between installed rows with the arrow keys', async () => {
    installBridge({ inventory: BROKEN })
    show(<ClaudeCodePlugins />)
    const first = await focusFirstRow('fmt')

    press('ArrowDown')

    expect(document.activeElement).not.toBe(first)
    expect(document.activeElement?.textContent).toContain('lint')
  })

  it('reaches the switch and then the menu with Tab', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    await focusFirstRow('fmt')

    press('Tab')
    focused('switch', 'Enable fmt')
    press('Tab')
    focused('button', 'More actions fmt')
  })

  it('skips the switch of a managed plugin', async () => {
    installBridge({
      inventory: {
        ...INVENTORY,
        installed: [installed('fmt', { scopes: [{ scope: 'managed', version: '1' }] })]
      }
    })
    show(<ClaudeCodePlugins />)
    await focusFirstRow('fmt')

    press('Tab')

    focused('button', 'More actions fmt')
  })

  it('reaches Install with Tab and keeps one tab stop for the list', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    await click('Browse', 'tab')
    await focusFirstRow('alpha')

    expect(screen.getByRole('button', { name: 'Install alpha' }).tabIndex).toBe(-1)
    press('Tab')
    focused('button', 'Install alpha')
  })

  it('reaches Refresh and then Remove with Tab', async () => {
    installBridge()
    show(<ClaudeCodeMarketplaces />)
    await focusFirstRow('acme')

    press('Tab')
    focused('button', 'Refresh acme')
    press('Tab')
    focused('button', 'Remove acme')
  })

  it('does not mark a row as expanded when Space is pressed', async () => {
    installBridge()
    show(<ClaudeCodePlugins />)
    const link = await focusFirstRow('fmt')

    press(' ')

    expect(link.getAttribute('aria-expanded')).toBe('false')
  })
})
