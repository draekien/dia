// @vitest-environment jsdom
import { Deferred, Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendModeAtom, transcriptWidthAtom } from './preferences'

const installBridge = (storedSettings: () => Promise<Record<string, unknown>>) => {
  const bridge = { storedSettings: vi.fn(storedSettings) }
  Object.assign(window, { dia: bridge })
  return bridge
}

afterEach(() => {
  localStorage.clear()
  Reflect.deleteProperty(window, 'dia')
})

describe.each([
  ['send mode', sendModeAtom, 'dia.sendMode', 'sendMode', 'queue', 'steer'],
  [
    'transcript width',
    transcriptWidthAtom,
    'dia.transcriptWidth',
    'transcriptWidth',
    'default',
    'wide'
  ]
] as const)('the %s', (_setting, atom, key, name, fallback, stored) => {
  const open = () => {
    const registry = AtomRegistry.make()
    registry.mount(atom as never)
    return registry
  }

  it('has the value it had before the update', async () => {
    installBridge(async () => ({ [name]: stored }))
    const registry = open()

    await vi.waitFor(() => expect(registry.get(atom as never)).toBe(stored))

    expect(localStorage.getItem(key)).toBe(stored)
  })

  it('keeps a choice made while the stored settings are read', async () => {
    const answer = Effect.runSync(Deferred.make<Record<string, unknown>>())
    const bridge = installBridge(() => Effect.runPromise(Deferred.await(answer)))
    const registry = open()
    await vi.waitFor(() => expect(bridge.storedSettings).toHaveBeenCalled())

    registry.set(atom as never, fallback as never)
    Effect.runSync(Deferred.succeed(answer, { [name]: stored }))
    await Effect.runPromise(Effect.yieldNow.pipe(Effect.repeat({ times: 10 })))

    expect([registry.get(atom as never), localStorage.getItem(key)]).toEqual([fallback, fallback])
  })

  it('is read from localStorage without asking the Host', () => {
    localStorage.setItem(key, stored)
    const bridge = installBridge(async () => ({}))

    const value = open().get(atom as never)

    expect([value, bridge.storedSettings.mock.calls]).toEqual([stored, []])
  })

  it('is stored in localStorage when chosen', () => {
    localStorage.setItem(key, fallback)
    installBridge(async () => ({}))
    const registry = open()

    registry.set(atom as never, stored as never)

    expect(localStorage.getItem(key)).toBe(stored)
  })
})
