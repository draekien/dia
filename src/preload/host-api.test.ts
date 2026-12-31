import { ActivityNotFound } from '@shared/domain/background-activity'
import { type HostEvent, PluginStatusChanged } from '@shared/ipc/contract'
import { PluginCallFailed, PluginNotServing } from '@shared/plugin/messages'
import { Data, Effect, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DiaRpcClient, makeHostApi } from './host-api'

class ConnectionError extends Data.TaggedError('ConnectionError')<{ readonly reason: string }> {}

const dropped = Stream.fail(new ConnectionError({ reason: 'connection dropped' }))

interface ClientScript {
  readonly subscriptions?: ReadonlyArray<Stream.Stream<HostEvent, ConnectionError>>
  readonly runActivity?: Effect.Effect<void, ActivityNotFound>
  readonly pluginSubscriptions?: ReadonlyArray<Stream.Stream<unknown, unknown>>
  readonly callPluginFailures?: number
  readonly notServingCalls?: number
  readonly callPluginResult?: Effect.Effect<unknown, PluginCallFailed>
}

const makeClient = (script: ClientScript = {}) => {
  let subscribeAttempts = 0
  const subscribeEvents = vi.fn(() => {
    const next = script.subscriptions?.[subscribeAttempts++]
    return next ?? Stream.never
  })
  let pluginSubscribeAttempts = 0
  const subscribePlugin = vi.fn(
    (_payload: { plugin: string; tag: string; payload: unknown }) =>
      script.pluginSubscriptions?.[pluginSubscribeAttempts++] ?? Stream.never
  )
  let callPluginAttempts = 0
  const callPlugin = vi.fn(
    (_payload: {
      plugin: string
      tag: string
      payload: unknown
      call: { id: string; resent: boolean }
    }) =>
      ++callPluginAttempts <= (script.callPluginFailures ?? 0)
        ? Effect.fail(new ConnectionError({ reason: 'connection down' }))
        : callPluginAttempts <= (script.notServingCalls ?? 0)
          ? Effect.fail(
              new PluginNotServing({ plugin: 'dia-other', tag: 'Count', message: 'loading' })
            )
          : (script.callPluginResult ?? Effect.succeed('done'))
  )
  const loadPlugin = vi.fn((payload: { name: string }) =>
    Effect.succeed({
      name: payload.name,
      origin: 'default' as const,
      root: `plugins/${payload.name}`,
      status: { _tag: 'Loaded' as const },
      memoryBytes: 0,
      provides: []
    })
  )
  const runActivity = vi.fn(
    (_payload: { plugin: string; id: string }) => script.runActivity ?? Effect.void
  )
  const setPluginOverride = vi.fn((_payload: { name: string; directory: string }) =>
    Effect.succeed({ _tag: 'Rejected' as const, message: 'no plugin.json' })
  )
  const client = {
    LoadPlugin: loadPlugin,
    SetPluginOverride: setPluginOverride,
    SubscribeEvents: subscribeEvents,
    SubscribePlugin: subscribePlugin,
    CallPlugin: callPlugin,
    RunActivity: runActivity
  } as unknown as DiaRpcClient
  return {
    client,
    subscribeEvents,
    subscribePlugin,
    callPlugin,
    loadPlugin,
    setPluginOverride,
    runActivity
  }
}

const makeApi = (client: DiaRpcClient) => {
  let issuedRequestIds = 0
  const warn = vi.fn()
  const api = makeHostApi({
    client: Effect.succeed(client),
    pickDirectory: async () => null,
    newRequestId: () => `request-${issuedRequestIds++}`,
    warn
  })
  return { api, warn, issuedRequestIds: () => issuedRequestIds }
}

const advance = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds)

describe('makeHostApi', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resends a plugin call under its one call id, marking every attempt after the first a resend', async () => {
    const { client, callPlugin } = makeClient({ callPluginFailures: 2 })
    const { api } = makeApi(client)

    const result = api.plugins.call('dia-other', 'Count', { n: 1 })
    await advance(1200)

    expect(await result).toEqual({ _tag: 'Success', value: 'done' })
    expect(callPlugin.mock.calls.map(([payload]) => payload.call)).toEqual([
      { id: 'request-0', resent: false },
      { id: 'request-0', resent: true },
      { id: 'request-0', resent: true }
    ])
  })

  it('sends a callWhenServed again under its one call id until the plugin serves it', async () => {
    const { client, callPlugin } = makeClient({ notServingCalls: 2 })
    const { api } = makeApi(client)

    const result = api.plugins.callWhenServed('dia-other', 'Count', { n: 1 })
    await advance(1200)

    expect(await result).toEqual({ _tag: 'Success', value: 'done' })
    expect(callPlugin.mock.calls.map(([payload]) => payload.call)).toEqual([
      { id: 'request-0', resent: false },
      { id: 'request-0', resent: true },
      { id: 'request-0', resent: true }
    ])
  })

  it('answers a call the plugin does not serve at once, without sending it again', async () => {
    const { client, callPlugin } = makeClient({ notServingCalls: 2 })
    const { api } = makeApi(client)

    const result = await api.plugins.call('dia-other', 'Count', { n: 1 })

    expect(result).toMatchObject({ _tag: 'Failure', error: { _tag: 'PluginNotServing' } })
    expect(callPlugin).toHaveBeenCalledTimes(1)
  })

  it('gives each plugin call its own call id', async () => {
    const { client, callPlugin } = makeClient()
    const { api } = makeApi(client)

    await Promise.all([
      api.plugins.call('dia-other', 'Count', { n: 1 }),
      api.plugins.call('dia-other', 'Count', { n: 1 })
    ])

    expect(callPlugin.mock.calls.map(([payload]) => payload.call)).toEqual([
      { id: 'request-0', resent: false },
      { id: 'request-1', resent: false }
    ])
  })

  it('sends the plugin call payload nested and unchanged', async () => {
    const { client, callPlugin } = makeClient()
    const { api } = makeApi(client)

    await api.plugins.call('dia-other', 'Count', { call: 'inner', id: 'inner' })

    expect(callPlugin.mock.calls.map(([payload]) => payload.payload)).toEqual([
      { call: 'inner', id: 'inner' }
    ])
  })

  it('stops resending a plugin call once the resend window has passed and rejects', async () => {
    const { client, callPlugin } = makeClient({ callPluginFailures: Number.MAX_SAFE_INTEGER })
    const { api } = makeApi(client)

    const rejected = expect(api.plugins.callWhenServed('dia-other', 'Count', {})).rejects.toThrow()
    await advance(31_000)
    await rejected
    const attemptsAtWindowEnd = callPlugin.mock.calls.length
    await advance(5_000)

    expect(callPlugin.mock.calls.length).toBe(attemptsAtWindowEnd)
  })

  it('delivers platform events from the stream it subscribes to after a drop', async () => {
    const reconnected = Stream.make(PluginStatusChanged.make({ name: 'dia-other' })).pipe(
      Stream.concat(Stream.never)
    )
    const { client, subscribeEvents } = makeClient({ subscriptions: [dropped, reconnected] })
    const { api } = makeApi(client)
    const changed: Array<string> = []
    let activityChanges = 0
    api.plugins.onStatusChanged((event) => changed.push(event.name))
    api.activities.onChanged(() => {
      activityChanges += 1
    })

    await advance(1500)

    expect(subscribeEvents).toHaveBeenCalledTimes(2)
    expect(changed).toEqual(['dia-other'])
    expect(activityChanges).toBe(1)
  })

  it('re-reads the activities after a reconnect', async () => {
    const { client } = makeClient({ subscriptions: [dropped] })
    const { api } = makeApi(client)
    let activityChanges = 0
    api.activities.onChanged(() => {
      activityChanges += 1
    })

    await advance(1500)

    expect(activityChanges).toBe(1)
  })

  it('sends the plugin and activity id to RunActivity and resolves null once it ran', async () => {
    const { client, runActivity } = makeClient()
    const { api } = makeApi(client)

    const result = await api.activities.run('claude-code', 'models')

    expect(runActivity.mock.calls.map(([payload]) => payload)).toEqual([
      { plugin: 'claude-code', id: 'models' }
    ])
    expect(result).toBeNull()
  })

  it('resolves running an unknown activity as the plain refusal', async () => {
    const { client } = makeClient({
      runActivity: Effect.fail(new ActivityNotFound({ plugin: 'claude-code', id: 'gone' }))
    })
    const { api } = makeApi(client)

    const result = await api.activities.run('claude-code', 'gone')

    expect(result).toStrictEqual({ _tag: 'ActivityNotFound', plugin: 'claude-code', id: 'gone' })
  })

  it('hands each value of plugins.stream to onValue in order, then resolves Done', async () => {
    const { client, subscribePlugin } = makeClient({ pluginSubscriptions: [Stream.make(1, 2)] })
    const { api } = makeApi(client)
    const received: Array<unknown> = []

    const end = await api.plugins.stream('dia-other', 'Count', { force: true }, (value) =>
      received.push(value)
    )

    expect(subscribePlugin.mock.calls.map(([payload]) => payload)).toEqual([
      { plugin: 'dia-other', tag: 'Count', payload: { force: true } }
    ])
    expect(received).toEqual([1, 2])
    expect(end).toEqual({ _tag: 'PluginSubscriptionDone' })
  })

  it('rejects a plugins.stream whose connection drops, without sending it again', async () => {
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [Stream.fail(new ConnectionError({ reason: 'connection dropped' }))]
    })
    const { api } = makeApi(client)

    await expect(api.plugins.stream('dia-other', 'Count', {}, () => undefined)).rejects.toThrow()
    await advance(5_000)

    expect(subscribePlugin).toHaveBeenCalledTimes(1)
  })

  it('resolves a plugins.stream the Host refuses with its error as data', async () => {
    const error = new PluginCallFailed({ error: { _tag: 'ProjectNotFoundError' } })
    const { client } = makeClient({ pluginSubscriptions: [Stream.fail(error)] })
    const { api } = makeApi(client)

    const end = await api.plugins.stream('dia-other', 'Count', {}, () => undefined)

    expect(end).toMatchObject({
      _tag: 'PluginSubscriptionFailure',
      error: { _tag: 'PluginCallFailed', error: { _tag: 'ProjectNotFoundError' } }
    })
  })

  it('sends the plugin name to LoadPlugin and resolves with the plugin state the Host returned', async () => {
    const { client, loadPlugin } = makeClient()
    const { api } = makeApi(client)

    const info = await api.plugins.load('example')

    expect(loadPlugin.mock.calls.map(([payload]) => payload)).toEqual([{ name: 'example' }])
    expect(info).toEqual({
      name: 'example',
      origin: 'default',
      root: 'plugins/example',
      status: { _tag: 'Loaded' },
      memoryBytes: 0,
      provides: []
    })
  })

  it('resolves a refused override as Rejected with the reason instead of throwing', async () => {
    const { client, setPluginOverride } = makeClient()
    const { api } = makeApi(client)

    const result = await api.plugins.setOverride('example', '/tree/example')

    expect(setPluginOverride.mock.calls.map(([payload]) => payload)).toEqual([
      { name: 'example', directory: '/tree/example' }
    ])
    expect(result).toEqual({ _tag: 'Rejected', message: 'no plugin.json' })
  })
})

describe('plugins.subscribe', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const follow = (api: ReturnType<typeof makeApi>['api']) => {
    const values: Array<unknown> = []
    const ends: Array<unknown> = []
    const unsubscribe = api.plugins.subscribe(
      'example',
      'Ticks',
      { payload: 1 },
      (value) => values.push(value),
      (end) => ends.push(end)
    )
    return { values, ends, unsubscribe }
  }

  it('hands each value to onValue, then Done to onEnd, sending the plugin, tag and payload unchanged', async () => {
    const { client, subscribePlugin } = makeClient({ pluginSubscriptions: [Stream.make('a', 'b')] })
    const { api } = makeApi(client)

    const { values, ends } = follow(api)
    await advance(0)

    expect(subscribePlugin.mock.calls.map(([payload]) => payload)).toEqual([
      { plugin: 'example', tag: 'Ticks', payload: { payload: 1 } }
    ])
    expect(values).toEqual(['a', 'b'])
    expect(ends).toEqual([{ _tag: 'PluginSubscriptionDone' }])
  })

  it('hands a PluginCallError to onEnd as plain Failure data and does not resubscribe', async () => {
    const notServing = new PluginNotServing({ plugin: 'example', tag: 'Ticks', message: 'gone' })
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [Stream.fail(notServing)]
    })
    const { api } = makeApi(client)

    const { ends } = follow(api)
    await advance(5_000)

    expect(ends).toEqual([
      {
        _tag: 'PluginSubscriptionFailure',
        error: { _tag: 'PluginNotServing', plugin: 'example', tag: 'Ticks', message: 'gone' }
      }
    ])
    expect(subscribePlugin).toHaveBeenCalledTimes(1)
  })

  it('subscribes again after a lost connection, warns, and does not call onEnd', async () => {
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [Stream.make('a').pipe(Stream.concat(dropped)), Stream.make('b')]
    })
    const { api, warn } = makeApi(client)

    const { values, ends } = follow(api)
    await advance(1_500)

    expect(subscribePlugin).toHaveBeenCalledTimes(2)
    expect(values).toEqual(['a', 'b'])
    expect(warn).toHaveBeenCalledWith(
      'Plugin subscription dropped; resubscribing',
      expect.objectContaining({ plugin: 'example', tag: 'Ticks' })
    )
    expect(ends).toEqual([{ _tag: 'PluginSubscriptionDone' }])
  })

  it('keeps resubscribing beyond the resend window', async () => {
    const drops = Array.from({ length: 40 }, () => dropped)
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [...drops, Stream.make('late')]
    })
    const { api } = makeApi(client)

    const { values } = follow(api)
    await advance(41_000)

    expect(subscribePlugin).toHaveBeenCalledTimes(41)
    expect(values).toEqual(['late'])
  })

  it('stops the subscription when the returned function is called', async () => {
    let interrupted = false
    const { client } = makeClient({
      pluginSubscriptions: [
        Stream.never.pipe(
          Stream.ensuring(
            Effect.sync(() => {
              interrupted = true
            })
          )
        )
      ]
    })
    const { api } = makeApi(client)
    const { unsubscribe } = follow(api)
    await advance(0)

    unsubscribe()
    await advance(0)

    expect(interrupted).toBe(true)
  })
})

describe('pickDirectory', () => {
  const apiPicking = (chosen: string | null) => {
    const client = {} as unknown as DiaRpcClient
    const pickDirectory = vi.fn(async (_defaultPath: string | null) => chosen)
    const api = makeHostApi({
      client: Effect.succeed(client),
      pickDirectory,
      newRequestId: () => 'request-0',
      warn: vi.fn()
    })
    return { api, pickDirectory }
  }

  it('resolves the path the user chose', async () => {
    const { api } = apiPicking('/tree/example')

    expect(await api.pickDirectory()).toBe('/tree/example')
  })

  it('resolves null when the user cancels the picker', async () => {
    const { api } = apiPicking(null)

    expect(await api.pickDirectory()).toBeNull()
  })

  it('opens the picker in the start folder it is given', async () => {
    const { api, pickDirectory } = apiPicking(null)

    await api.pickDirectory('F:/Dev')

    expect(pickDirectory).toHaveBeenCalledWith('F:/Dev')
  })

  it('opens the picker with no start folder when none is given', async () => {
    const { api, pickDirectory } = apiPicking(null)

    await api.pickDirectory()

    expect(pickDirectory).toHaveBeenCalledWith(null)
  })
})
