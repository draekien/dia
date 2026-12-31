// @vitest-environment jsdom
import { Effect, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyStoredSetting } from './stored-setting'

const Mode = Schema.Literals(['queue', 'steer'])
const KEY = 'dia.sendMode'

const installBridge = (storedSettings: () => Promise<Record<string, unknown>>) => {
  const bridge = { storedSettings: vi.fn(storedSettings) }
  Object.assign(window, { dia: bridge })
  return bridge
}

const copy = () => Effect.runPromise(copyStoredSetting(KEY, 'sendMode', Mode))

afterEach(() => {
  localStorage.clear()
  Reflect.deleteProperty(window, 'dia')
})

describe('copyStoredSetting', () => {
  it('copies the value of settings.json into localStorage', async () => {
    installBridge(async () => ({ sendMode: 'steer' }))

    const value = await copy()

    expect([value, localStorage.getItem(KEY)]).toEqual([Option.some('steer'), 'steer'])
  })

  it('does not ask while the key is present', async () => {
    localStorage.setItem(KEY, 'queue')
    const bridge = installBridge(async () => ({ sendMode: 'steer' }))

    const value = await copy()

    expect([value, bridge.storedSettings.mock.calls]).toEqual([Option.some('queue'), []])
  })

  it('keeps a choice made while the stored settings are read', async () => {
    installBridge(async () => {
      localStorage.setItem(KEY, 'queue')
      return { sendMode: 'steer' }
    })

    const value = await copy()

    expect([value, localStorage.getItem(KEY)]).toEqual([Option.some('queue'), 'queue'])
  })

  it.each([
    ['the call fails', () => Promise.reject(new Error('the Host is gone'))],
    ['settings.json is malformed, so nothing is returned', async () => ({})],
    ['the value does not decode', async () => ({ sendMode: 'later' })]
  ])('writes nothing and asks again when %s', async (_case, answer) => {
    const bridge = installBridge(answer)

    const first = await copy()
    await copy()

    expect([first, localStorage.getItem(KEY), bridge.storedSettings.mock.calls.length]).toEqual([
      Option.none(),
      null,
      2
    ])
  })

  it('reads a stored value that does not decode as none without asking', async () => {
    localStorage.setItem(KEY, 'later')
    const bridge = installBridge(async () => ({ sendMode: 'steer' }))

    const value = await copy()

    expect([value, bridge.storedSettings.mock.calls]).toEqual([Option.none(), []])
  })
})
