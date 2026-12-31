// @vitest-environment jsdom
import type { PermissionMode } from '@dia/plugin'
import { useServiceAtom } from '@dia/renderer-plugin'
import { type AgentAdaptersUi, AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { Effect } from 'effect'
import type { Atom } from 'effect/reactivity'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { makeAgentAdaptersUi } from './ui-atoms'

const listeners = new Map<string, (value: unknown) => void>()
const calls: Array<readonly [string, string, unknown]> = []
let answers: Record<string, unknown> = {}

const emit = (plugin: string, tag: string, payload: unknown, value: unknown) =>
  waitFor(() => {
    const listener = listeners.get(JSON.stringify([plugin, tag, payload]))
    if (listener === undefined) throw new Error(`Nothing follows ${tag}`)
    act(() => listener(value))
  })

const preferences = {
  revision: 1,
  preferences: {
    adapters: { a: { models: { opus: 'hidden' } }, b: { models: { haiku: 'favourite' } } },
    defaults: { permissionMode: 'default' }
  }
}

function Shown<A>({ atomOf }: { readonly atomOf: (ui: AgentAdaptersUi) => Atom.Atom<A> }) {
  const value = useServiceAtom(AgentAdaptersUiKey, atomOf, 'absent' as A)
  return <output>{JSON.stringify(value) ?? 'loading'}</output>
}

const shown = () => screen.getByRole('status').textContent

const provide = () =>
  startRendererRegistry({
    'dia-agent-adapters': (ctx) => ctx.provide(AgentAdaptersUiKey, makeAgentAdaptersUi())
  })

beforeEach(() => {
  listeners.clear()
  calls.length = 0
  answers = {}
  Object.assign(window, {
    dia: {
      plugins: {
        subscribe: (
          plugin: string,
          tag: string,
          payload: unknown,
          onValue: (value: unknown) => void
        ) => {
          listeners.set(JSON.stringify([plugin, tag, payload]), onValue)
          return () => undefined
        },
        callWhenServed: async (plugin: string, tag: string, payload: unknown) => {
          calls.push([plugin, tag, payload])
          return answers[tag] ?? { _tag: 'Success', value: null }
        },
        onStatusChanged: () => () => undefined
      }
    }
  })
})

afterEach(async () => {
  cleanup()
  await startRendererRegistry({})
})

interface FollowedCase {
  readonly name: string
  readonly atomOf: (ui: AgentAdaptersUi) => Atom.Atom<unknown>
  readonly source: readonly [plugin: string, tag: string, payload: unknown]
  readonly sent: unknown
  readonly loading: string
  readonly value: unknown
}

const followed: ReadonlyArray<FollowedCase> = [
  {
    name: 'adapters',
    atomOf: (ui) => ui.adapters,
    source: ['dia-agent-adapters', 'FollowAdapters', {}],
    sent: [{ id: 'a', label: 'A', textGeneration: true }],
    loading: '[]',
    value: [{ id: 'a', label: 'A', textGeneration: true }]
  },
  {
    name: 'status(adapter)',
    atomOf: (ui) => ui.status('a'),
    source: ['dia-agent-adapters', 'FollowAdapterStatus', { adapter: 'a' }],
    sent: {
      revision: 1,
      status: {
        health: { _tag: 'HealthNotChecked' },
        checking: true,
        installPathOverride: null
      }
    },
    loading: 'loading',
    value: { health: { _tag: 'HealthNotChecked' }, checking: true, installPathOverride: null }
  },
  {
    name: 'models(adapter)',
    atomOf: (ui) => ui.models('a'),
    source: ['dia-agent-adapters', 'FollowModels', { adapter: 'a' }],
    sent: { revision: 1, state: { _tag: 'Loading' } },
    loading: 'loading',
    value: { _tag: 'Loading' }
  },
  {
    name: 'preferences(adapter)',
    atomOf: (ui) => ui.preferences('a'),
    source: ['dia-runs', 'FollowModelPreferences', {}],
    sent: preferences,
    loading: 'loading',
    value: {
      defaults: { permissionMode: 'default' },
      adapters: { a: { models: { opus: 'hidden' } } }
    }
  }
]

describe.each(followed)('AgentAdaptersUi.$name', ({ atomOf, source, sent, loading, value }) => {
  it('gives `absent` while no plugin provides the service', () => {
    render(<Shown atomOf={atomOf} />)

    expect(shown()).toBe('"absent"')
  })

  it('gives its loading value until the Host answers, then the answer', async () => {
    await provide()
    render(<Shown atomOf={atomOf} />)
    const before = shown()

    await emit(...source, sent)

    await waitFor(() => expect(JSON.parse(shown() ?? '')).toEqual(value))
    expect(before).toBe(loading)
  })
})

describe('AgentAdaptersUi.disabledPermissionModes(adapter, cwd)', () => {
  const atomOf = (ui: AgentAdaptersUi): Atom.Atom<ReadonlyArray<PermissionMode>> =>
    ui.disabledPermissionModes('a', '/repo')

  it('gives `absent` while no plugin provides the service', () => {
    render(<Shown atomOf={atomOf} />)

    expect(shown()).toBe('"absent"')
  })

  it('is empty until the Host answers, then the modes of that adapter and directory', async () => {
    answers = { GetDisabledPermissionModes: { _tag: 'Success', value: ['auto'] } }
    await provide()
    render(<Shown atomOf={atomOf} />)
    const before = shown()

    await waitFor(() => expect(shown()).toBe('["auto"]'))
    expect([before, calls]).toEqual([
      '[]',
      [['dia-agent-adapters', 'GetDisabledPermissionModes', { adapter: 'a', cwd: '/repo' }]]
    ])
  })
})

describe('AgentAdaptersUi.setPreferences', () => {
  it('stores the defaults and one model mark through dia-runs', async () => {
    const ui = makeAgentAdaptersUi()

    await Effect.runPromise(ui.setPreferences({ defaults: { permissionMode: 'default' } }))
    await Effect.runPromise(
      ui.setPreferences({ adapter: 'a', model: 'opus', preference: 'favourite' })
    )

    expect(calls.map(([plugin, tag]) => [plugin, tag])).toEqual([
      ['dia-runs', 'SetAgentDefaults'],
      ['dia-runs', 'SetModelPreference']
    ])
  })

  it('fails with the refusal when no model would stay visible', async () => {
    answers = {
      SetModelPreference: {
        _tag: 'Failure',
        error: {
          _tag: 'PluginCallFailed',
          plugin: 'dia-runs',
          tag: 'SetModelPreference',
          error: { _tag: 'LastVisibleModel', message: 'At least one model must stay visible' }
        }
      }
    }

    const refusal = await Effect.runPromise(
      Effect.flip(
        makeAgentAdaptersUi().setPreferences({ adapter: 'a', model: 'opus', preference: 'hidden' })
      )
    )

    expect(refusal.message).toBe('At least one model must stay visible')
  })
})
