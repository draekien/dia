import { type AdapterStatusSnapshot, HealthNotChecked } from '@shared/domain/adapter-status'
import { Deny, FreeformResponse } from '@shared/domain/attention'
import { ActivityNotFound } from '@shared/domain/background-activity'
import {
  EMPTY_MODEL_PREFERENCES,
  type ModelPreferencesSnapshot
} from '@shared/domain/model-preferences'
import { emptyPaneChatState } from '@shared/domain/pane-chat'
import {
  AgentName,
  DirectoryNotFoundError,
  EMPTY_WORKSPACE,
  ProjectId,
  ProjectNotFoundError
} from '@shared/domain/project'
import {
  AgentItem,
  ProjectRemoved,
  type RemovalProgress,
  Removed,
  Removing
} from '@shared/domain/project-removal'
import { NoActivity, type RunSummary, StatusIdle } from '@shared/domain/run-summary'
import { WorkspaceProblemError } from '@shared/domain/workspace-problem'
import {
  type IpcEvent,
  type ModelCatalogSnapshotJson,
  PaneTurnStatusChanged,
  type RunSummariesReplaced,
  type WorkspaceChanged
} from '@shared/ipc/contract'
import type { EventFrame } from '@shared/ipc/rpc'
import { PluginCallFailed, PluginNotServing } from '@shared/plugin/messages'
import { Data, Deferred, Effect, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DiaRpcClient, makeHostApi } from './host-api'

const PANE = '00000000-0000-4000-8000-00000000000a'
const PROJECT = ProjectId.make('00000000-0000-4000-8000-000000000001')
const SUMMARY: RunSummary = {
  paneId: PANE,
  status: StatusIdle.make({}),
  activity: NoActivity.make({})
}

const statusEvent = (label: string): IpcEvent => PaneTurnStatusChanged.make({ paneId: PANE, label })
const paneFrame = (seq: number, text: string): EventFrame => ({
  _tag: 'PaneEvent',
  paneId: PANE,
  seq,
  event: statusEvent(text)
})
const reloadFrame: EventFrame = { _tag: 'ReloadHistory', paneId: PANE }

const SNAPSHOT_JSON: ModelCatalogSnapshotJson = {
  revision: 7,
  state: {
    _tag: 'Ready',
    models: [
      {
        value: 'sonnet',
        displayName: 'Sonnet',
        description: 'Everyday tasks',
        adaptiveThinking: true,
        effortLevels: ['low', 'medium', 'high'],
        autoMode: true,
        fastMode: false
      }
    ],
    fetchedAt: '2026-10-25T15:00:00.000Z',
    refreshing: false
  }
}

const ADAPTER_STATUS: AdapterStatusSnapshot = {
  revision: 3,
  status: { health: HealthNotChecked.make({}), checking: false, installPathOverride: null }
}
const PREFERENCES: ModelPreferencesSnapshot = {
  revision: 5,
  preferences: EMPTY_MODEL_PREFERENCES
}

class ConnectionError extends Data.TaggedError('ConnectionError')<{ readonly reason: string }> {}

const dropped = Stream.fail(new ConnectionError({ reason: 'connection dropped' }))

const afterListenersAttach = (stream: Stream.Stream<EventFrame, ConnectionError>) =>
  Stream.fromEffect(Effect.promise(() => Promise.resolve())).pipe(
    Stream.drain,
    Stream.concat(stream)
  )

interface ClientScript {
  readonly subscriptions?: ReadonlyArray<Stream.Stream<EventFrame, ConnectionError>>
  readonly registerProject?: Effect.Effect<void, DirectoryNotFoundError>
  readonly removeProject?: Stream.Stream<RemovalProgress, ProjectNotFoundError>
  readonly runActivity?: Effect.Effect<void, ActivityNotFound>
  readonly resolveImportConflict?: Effect.Effect<void, WorkspaceProblemError>
  readonly paneChatSeq?: number
  readonly pluginSubscriptions?: ReadonlyArray<Stream.Stream<unknown, unknown>>
  readonly callPluginFailures?: number
  readonly callPluginResult?: Effect.Effect<unknown, PluginCallFailed>
}

const makeClient = (script: ClientScript = {}) => {
  let subscribeAttempts = 0
  const subscribeEvents = vi.fn((_payload: { cursors: Record<string, number> }) => {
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
        : (script.callPluginResult ?? Effect.succeed('done'))
  )
  const getWorkspace = vi.fn(() => Effect.succeed(EMPTY_WORKSPACE))
  const getRunSummaries = vi.fn(() => Effect.succeed([SUMMARY]))
  const registerProject = vi.fn(
    (_payload: { projectId: string; directory: string }) => script.registerProject ?? Effect.void
  )
  const removeProject = vi.fn(
    (_payload: { projectId: string; force: boolean }) => script.removeProject ?? Stream.empty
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
  const setMetaRemote = vi.fn((payload: { url: string }) =>
    Effect.succeed({ _tag: 'MetaRepoState' as const, remoteUrl: payload.url, branch: 'main' })
  )
  const setPluginOverride = vi.fn((_payload: { name: string; directory: string }) =>
    Effect.succeed({ _tag: 'Rejected' as const, message: 'no plugin.json' })
  )
  const resolveImportConflict = vi.fn(
    (_payload: { agentId: string; resolution: string }) =>
      script.resolveImportConflict ?? Effect.void
  )
  const client = {
    GetPaneChat: () => Effect.succeed({ state: emptyPaneChatState, seq: script.paneChatSeq ?? 0 }),
    ResolveImportConflict: resolveImportConflict,
    LoadPlugin: loadPlugin,
    SetPluginOverride: setPluginOverride,
    SubscribeEvents: subscribeEvents,
    SubscribePlugin: subscribePlugin,
    CallPlugin: callPlugin,
    GetWorkspace: getWorkspace,
    GetRunSummaries: getRunSummaries,
    RegisterProject: registerProject,
    RemoveProject: removeProject,
    RunActivity: runActivity,
    SetMetaRemote: setMetaRemote
  } as unknown as DiaRpcClient
  return {
    client,
    subscribeEvents,
    subscribePlugin,
    callPlugin,
    getWorkspace,
    getRunSummaries,
    registerProject,
    removeProject,
    loadPlugin,
    setPluginOverride,
    runActivity,
    setMetaRemote,
    resolveImportConflict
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

  it('resends a session command that failed while the connection was down under the one call id it was issued', async () => {
    const { client, callPlugin } = makeClient({ callPluginFailures: 2 })
    const { api, issuedRequestIds } = makeApi(client)

    api.sendMessage(PANE, 'hello', 'queue')
    await advance(1200)

    expect(callPlugin.mock.calls.map(([payload]) => payload.call)).toEqual([
      { id: 'request-0', resent: false },
      { id: 'request-0', resent: true },
      { id: 'request-0', resent: true }
    ])
    expect(issuedRequestIds()).toBe(1)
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

  it('sends SendMessage to dia-runs with the pane as the run and the text and mode unchanged', async () => {
    const { client, callPlugin } = makeClient()
    const { api } = makeApi(client)

    api.sendMessage(PANE, 'change course', 'steer')
    await advance(0)

    expect(
      callPlugin.mock.calls.map(([payload]) => [payload.plugin, payload.tag, payload.payload])
    ).toEqual([['dia-runs', 'SendMessage', { runId: PANE, text: 'change course', mode: 'steer' }]])
  })

  it('sends the adapter calls to dia-agent-adapters with the adapter id in the payload and the slash command call to dia-runs', async () => {
    const { client, callPlugin } = makeClient()
    const { api } = makeApi(client)

    void api.models.get('adapter-b')
    void api.adapter.getDisabledPermissionModes('adapter-b', '/repo')
    void api.adapter.getAttachmentTypes('adapter-b')
    void api.adapter.setInstallPath('adapter-b', '/bin/agent')
    void api.adapter.getSlashCommands('adapter-b', '/repo')
    await advance(0)

    expect(
      callPlugin.mock.calls.map(([payload]) => [payload.plugin, payload.tag, payload.payload])
    ).toEqual([
      ['dia-agent-adapters', 'GetModels', { adapter: 'adapter-b' }],
      ['dia-agent-adapters', 'GetDisabledPermissionModes', { adapter: 'adapter-b', cwd: '/repo' }],
      ['dia-agent-adapters', 'GetAttachmentTypes', { adapter: 'adapter-b' }],
      ['dia-agent-adapters', 'SetInstallPath', { adapter: 'adapter-b', path: '/bin/agent' }],
      ['dia-runs', 'GetSlashCommands', { adapter: 'adapter-b', cwd: '/repo' }]
    ])
  })

  it('subscribes to the adapter list and to the models of one adapter by its id', async () => {
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [
        Stream.make([{ id: 'adapter-b', label: 'B' }]),
        Stream.make(SNAPSHOT_JSON)
      ]
    })
    const { api } = makeApi(client)
    const received: Array<unknown> = []
    api.adapters.onChanged((adapters) => received.push(adapters))
    api.models.onChanged('adapter-b', (snapshot) => received.push(snapshot))

    await advance(10)

    expect(
      subscribePlugin.mock.calls.map(([payload]) => [payload.plugin, payload.tag, payload.payload])
    ).toEqual([
      ['dia-agent-adapters', 'FollowAdapters', {}],
      ['dia-agent-adapters', 'FollowModels', { adapter: 'adapter-b' }]
    ])
    expect(received).toEqual([[{ id: 'adapter-b', label: 'B' }], SNAPSHOT_JSON])
  })

  it('sends the pending prompt requestId in the payload, apart from the call id, when resolving a prompt', async () => {
    const { client, callPlugin } = makeClient()
    const { api } = makeApi(client)

    api.resolvePermission(PANE, 'prompt-permission', Deny.make({ message: 'no' }))
    api.resolveQuestion(
      PANE,
      'prompt-question',
      FreeformResponse.make({ questions: [], response: 'skip' })
    )
    api.resolvePlanReview(PANE, 'prompt-plan', true)
    await advance(0)

    expect(
      callPlugin.mock.calls.map(([payload]) => [
        payload.tag,
        (payload.payload as { requestId: string }).requestId,
        payload.call.id
      ])
    ).toEqual([
      ['ResolvePermission', 'prompt-permission', 'request-0'],
      ['ResolveQuestion', 'prompt-question', 'request-1'],
      ['ResolvePlanReview', 'prompt-plan', 'request-2']
    ])
  })

  it('stops resending a session command once the resend window has passed and reports the failure', async () => {
    const { client, callPlugin } = makeClient({ callPluginFailures: Number.MAX_SAFE_INTEGER })
    const { api, warn } = makeApi(client)

    api.sendMessage(PANE, 'hello', 'queue')
    await advance(31_000)
    const attemptsAtWindowEnd = callPlugin.mock.calls.length
    await advance(5_000)

    expect(callPlugin.mock.calls.length).toBe(attemptsAtWindowEnd)
    expect(warn).toHaveBeenCalledWith('Command SendMessage failed', expect.any(ConnectionError))
  })

  it('resolves a refused model preference as the encoded error dia-runs failed with', async () => {
    const refusal = { _tag: 'LastVisibleModel', message: 'At least one model must stay visible' }
    const { client } = makeClient({
      callPluginResult: Effect.fail(new PluginCallFailed({ error: refusal }))
    })
    const { api } = makeApi(client)

    expect(await api.adapter.setModelPreference('dia-claude-code', 'opus', 'hidden')).toEqual(
      refusal
    )
  })

  it('subscribes with no cursors at first and resumes from the last received sequence number after a drop', async () => {
    const { client, subscribeEvents } = makeClient({
      subscriptions: [
        afterListenersAttach(
          Stream.make(paneFrame(1, 'a'), paneFrame(2, 'b')).pipe(Stream.concat(dropped))
        )
      ]
    })
    const { api } = makeApi(client)
    const received: Array<string> = []
    api.onPaneEvent((frame) => {
      if (frame.event._tag === 'PaneTurnStatusChanged') received.push(frame.event.label ?? '')
    })

    await advance(1500)

    expect(subscribeEvents.mock.calls.map(([payload]) => payload.cursors)).toEqual([
      {},
      { [PANE]: 2 }
    ])
    expect(received).toEqual(['a', 'b'])
  })

  it('hands each pane event to onPaneEvent with its sequence number', async () => {
    const { client } = makeClient({
      subscriptions: [
        afterListenersAttach(
          Stream.make(paneFrame(1, 'a'), paneFrame(2, 'b')).pipe(Stream.concat(dropped))
        )
      ]
    })
    const { api } = makeApi(client)
    const received: Array<[number, string]> = []
    api.onPaneEvent((frame) => {
      if (frame.event._tag === 'PaneTurnStatusChanged')
        received.push([frame.seq, frame.event.label ?? ''])
    })

    await advance(1500)

    expect(received).toEqual([
      [1, 'a'],
      [2, 'b']
    ])
  })

  it('resubscribes from a fetched chat snapshot when no later event arrived for its pane', async () => {
    const snapshotFetched = Deferred.makeUnsafe<void>()
    const { client, subscribeEvents } = makeClient({
      paneChatSeq: 40,
      subscriptions: [
        Stream.fromEffect(Deferred.await(snapshotFetched)).pipe(
          Stream.drain,
          Stream.concat(dropped)
        )
      ]
    })
    const { api } = makeApi(client)

    await api.getPaneChat(PANE)
    Deferred.doneUnsafe(snapshotFetched, Effect.void)
    await advance(1500)

    expect(subscribeEvents.mock.calls[1][0].cursors).toEqual({ [PANE]: 40 })
  })

  it('keeps a pane cursor that is ahead of a fetched chat snapshot', async () => {
    const snapshotFetched = Deferred.makeUnsafe<void>()
    const { client, subscribeEvents } = makeClient({
      paneChatSeq: 3,
      subscriptions: [
        Stream.make(paneFrame(5, 'a')).pipe(
          Stream.concat(Stream.fromEffect(Deferred.await(snapshotFetched)).pipe(Stream.drain)),
          Stream.concat(dropped)
        )
      ]
    })
    const { api } = makeApi(client)
    await advance(0)

    await api.getPaneChat(PANE)
    Deferred.doneUnsafe(snapshotFetched, Effect.void)
    await advance(1500)

    expect(subscribeEvents.mock.calls[1][0].cursors).toEqual({ [PANE]: 5 })
  })

  it('asks the renderer to reload a pane history on ReloadHistory and forgets that pane cursor', async () => {
    const { client, subscribeEvents } = makeClient({
      subscriptions: [
        afterListenersAttach(
          Stream.make(paneFrame(4, 'a'), reloadFrame).pipe(Stream.concat(dropped))
        )
      ]
    })
    const { api } = makeApi(client)
    const reloads: Array<string> = []
    api.onHistoryReloadRequested((paneId) => reloads.push(paneId))

    await advance(1500)

    expect(reloads).toEqual([PANE])
    expect(subscribeEvents.mock.calls[1][0].cursors).toEqual({})
  })

  it('re-reads the workspace and every agent summary after a reconnect but not on the first connection', async () => {
    const { client, getWorkspace } = makeClient({ subscriptions: [dropped] })
    const { api } = makeApi(client)
    const workspaces: Array<WorkspaceChanged> = []
    const replaced: Array<RunSummariesReplaced> = []
    api.onWorkspaceChanged((event) => workspaces.push(event))
    api.onRunSummariesReplaced((event) => replaced.push(event))

    await advance(10)
    expect(getWorkspace).not.toHaveBeenCalled()

    await advance(1500)

    expect(workspaces.map((event) => event.workspace)).toEqual([EMPTY_WORKSPACE])
    expect(replaced.map((event) => event.summaries)).toEqual([[SUMMARY]])
  })

  it('follows the model list and adapter status through dia-agent-adapters and the model preferences through dia-runs', async () => {
    const { client, subscribePlugin } = makeClient({
      pluginSubscriptions: [
        Stream.make(SNAPSHOT_JSON),
        Stream.make(ADAPTER_STATUS),
        Stream.make(PREFERENCES)
      ]
    })
    const { api } = makeApi(client)
    const received: Array<unknown> = []
    api.models.onChanged('dia-claude-code', (snapshot) => received.push(snapshot))
    api.adapter.onStatusChanged('dia-claude-code', (snapshot) => received.push(snapshot))
    api.adapter.onPreferencesChanged((snapshot) => received.push(snapshot))

    await advance(10)

    expect(subscribePlugin.mock.calls.map(([payload]) => [payload.plugin, payload.tag])).toEqual([
      ['dia-agent-adapters', 'FollowModels'],
      ['dia-agent-adapters', 'FollowAdapterStatus'],
      ['dia-runs', 'FollowModelPreferences']
    ])
    expect(received).toEqual([SNAPSHOT_JSON, ADAPTER_STATUS, PREFERENCES])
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

  it('sends the remote URL to SetMetaRemote unchanged and resolves its state', async () => {
    const { client, setMetaRemote } = makeClient()
    const { api } = makeApi(client)

    const result = await api.metaRepo.setRemote('git@github.com:me/meta.git')

    expect(setMetaRemote.mock.calls.map(([payload]) => payload)).toEqual([
      { url: 'git@github.com:me/meta.git' }
    ])
    expect(result).toStrictEqual({
      _tag: 'MetaRepoState',
      remoteUrl: 'git@github.com:me/meta.git',
      branch: 'main'
    })
  })

  it('sends the agent id and resolution to ResolveImportConflict unchanged and resolves null', async () => {
    const { client, resolveImportConflict } = makeClient()
    const { api } = makeApi(client)

    const result = await api.workspaceProblems.resolveImportConflict('pane-b', 'import')

    expect(resolveImportConflict.mock.calls.map(([payload]) => payload)).toEqual([
      { agentId: 'pane-b', resolution: 'import' }
    ])
    expect(result).toBeNull()
  })

  it('resolves a refused import conflict resolution as its reason', async () => {
    const { client } = makeClient({
      resolveImportConflict: Effect.fail(new WorkspaceProblemError({ reason: 'project removing' }))
    })
    const { api } = makeApi(client)

    expect(await api.workspaceProblems.resolveImportConflict('pane-b', 'discard')).toBe(
      'project removing'
    )
  })

  it('resolves running an unknown activity as the plain refusal', async () => {
    const { client } = makeClient({
      runActivity: Effect.fail(new ActivityNotFound({ plugin: 'claude-code', id: 'gone' }))
    })
    const { api } = makeApi(client)

    const result = await api.activities.run('claude-code', 'gone')

    expect(result).toStrictEqual({ _tag: 'ActivityNotFound', plugin: 'claude-code', id: 'gone' })
  })

  it('sends the project id and directory to RegisterProject and resolves null once registered', async () => {
    const { client, registerProject } = makeClient()
    const { api } = makeApi(client)

    const result = await api.registerProject(PROJECT, '/repo')

    expect(registerProject.mock.calls.map(([payload]) => payload)).toEqual([
      { projectId: PROJECT, directory: '/repo' }
    ])
    expect(result).toBeNull()
  })

  it('resolves a refused registration as the plain refusal, so it survives contextBridge', async () => {
    const error = new DirectoryNotFoundError({ directory: '/missing' })
    const { client } = makeClient({ registerProject: Effect.fail(error) })
    const { api } = makeApi(client)

    const result = await api.registerProject(PROJECT, '/missing')

    expect(result).toStrictEqual({ _tag: 'DirectoryNotFoundError', directory: '/missing' })
  })

  it('forwards every removal progress step in order and sends the force flag unchanged', async () => {
    const item = AgentItem.make({ paneId: PANE, name: AgentName.make('heron') })
    const steps: Array<RemovalProgress> = [
      Removing.make({ item }),
      Removed.make({ item }),
      ProjectRemoved.make({})
    ]
    const { client, removeProject } = makeClient({ removeProject: Stream.fromIterable(steps) })
    const { api } = makeApi(client)
    const received: Array<RemovalProgress> = []

    await api.removeProject(PROJECT, true, (progress) => received.push(progress))

    expect(removeProject.mock.calls.map(([payload]) => payload)).toEqual([
      { projectId: PROJECT, force: true }
    ])
    expect(received).toEqual(steps)
  })

  it('resolves removing a project that is already gone instead of rejecting', async () => {
    const error = new ProjectNotFoundError({ projectId: PROJECT })
    const { client } = makeClient({ removeProject: Stream.fail(error) })
    const { api } = makeApi(client)

    await expect(api.removeProject(PROJECT, false, () => undefined)).resolves.toBeUndefined()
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

describe('projects folder', () => {
  const apiStoring = (stored: string | null) => {
    const calls: Array<string> = []
    let folder = stored
    const client = {
      GetProjectsFolder: () => Effect.sync(() => folder),
      SetProjectsFolder: (payload: { readonly folder: string }) =>
        Effect.sync(() => {
          calls.push(`set:${payload.folder}`)
          folder = payload.folder
        }),
      ClearProjectsFolder: () =>
        Effect.sync(() => {
          calls.push('clear')
          folder = null
        })
    } as unknown as DiaRpcClient
    return { api: makeApi(client).api, calls }
  }

  it('resolves the projects folder the Host reports', async () => {
    const { api } = apiStoring('F:/Dev')

    expect(await api.getProjectsFolder()).toBe('F:/Dev')
  })

  it('sends the chosen folder to the Host', async () => {
    const { api, calls } = apiStoring(null)

    await api.setProjectsFolder('F:/Dev')

    expect(calls).toEqual(['set:F:/Dev'])
  })

  it('asks the Host to clear the projects folder', async () => {
    const { api, calls } = apiStoring('F:/Dev')

    await api.clearProjectsFolder()

    expect(calls).toEqual(['clear'])
  })
})
