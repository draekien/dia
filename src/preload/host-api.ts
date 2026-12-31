import { ActivityInfo, ActivityNotFound } from '@shared/domain/background-activity'
import {
  CreateTabRequest,
  ImportableSession,
  type RegisterProjectRefusal,
  Workspace
} from '@shared/domain/project'
import { RemovalProgress } from '@shared/domain/project-removal'
import { WorkspaceProblem } from '@shared/domain/workspace-problem'
import {
  ActivitiesChanged,
  type ActivityNotFoundJson,
  type DiaApi,
  type IpcEvent,
  type ModelCatalogSnapshotJson,
  type PluginCallResultJson,
  type PluginSubscriptionEndJson
} from '@shared/ipc/contract'
import type { DiaRpcs, EventFrame, PaneEventFrame } from '@shared/ipc/rpc'
import {
  PluginCallError,
  PluginSubscriptionDone,
  PluginSubscriptionEnd,
  PluginSubscriptionFailure
} from '@shared/plugin/messages'
import { Duration, Effect, Fiber, Ref, Schedule, Schema, Stream } from 'effect'
import type { RpcClient, RpcClientError } from 'effect/rpc'

/** The typed client of the Host's RPC surface. */
export type DiaRpcClient = RpcClient.FromGroup<typeof DiaRpcs, RpcClientError.RpcClientError>

/**
 * The part of `window.dia` that talks to the Host. Window-level operations (title bar, DevTools,
 * updater, version) are not part of it.
 */
export type HostApi = Omit<
  DiaApi,
  | 'setTitleBarOverlay'
  | 'getAppVersion'
  | 'getUpdateStatus'
  | 'checkForUpdates'
  | 'installUpdate'
  | 'toggleDevTools'
  | 'onUpdateStatusChanged'
  | 'getStartupLog'
  | 'onStartupLogChanged'
  | 'revealPath'
  | 'pickFile'
  | 'pathForFile'
>

/**
 * Everything {@link makeHostApi} needs from its environment. `client` resolves once the Host
 * connection is open. `pickDirectory` opens
 * the native directory picker starting at the given path. `newRequestId` mints the identifier
 * that makes a resent command idempotent, and the id of a plugin call. `warn` reports failures that have no caller to throw
 * to.
 */
export interface HostApiDeps {
  readonly client: Effect.Effect<DiaRpcClient>
  readonly pickDirectory: (defaultPath: string | null) => Promise<string | null>
  readonly newRequestId: () => string
  readonly warn: (message: string, detail?: unknown) => void
}

/** How long a command or query keeps being resent while the Host connection is down. */
export const RESEND_WINDOW = Duration.seconds(30)

const RUNS_PLUGIN = 'dia-runs'
const WORKSPACE_PLUGIN = 'dia-workspace'
const AGENT_ADAPTERS_PLUGIN = 'dia-agent-adapters'
const RESEND_INTERVAL = Duration.millis(500)
const RESUBSCRIBE_INTERVAL = Duration.seconds(1)

const resendSchedule = Schedule.spaced(RESEND_INTERVAL).pipe(
  Schedule.upTo({ duration: RESEND_WINDOW })
)

/**
 * Builds the Host-backed half of `window.dia` over an RPC client and starts consuming the Host's
 * event stream in the background.
 *
 * Commands return immediately and are resent with the same `commandId` while the connection is
 * down, for up to {@link RESEND_WINDOW}; the Host applies each `commandId` once. A plugin call is
 * resent the same way under one call id, marked as a resend after its first attempt. The event
 * stream resumes after a dropped connection from the last sequence number received per pane;
 * when the Host cannot replay what was missed it asks the renderer to reload that pane's history
 * (`onHistoryReloadRequested`).
 *
 * Values cross `contextBridge`, which drops prototypes, so every result is plain data: a typed
 * error (`registerProject`) resolves in its encoded form (`archiveTab`, `deleteTab` and `unarchiveTab` resolve its reason, `listImportableSessions` and `importSessions` resolve `null` for a gone project), and only a lost connection is retried. `removeProject` and `importSessions` are not retried: they reject when the connection drops.
 *
 * The project, tab and workspace members are calls to the `dia-workspace` plugin, which applies
 * a command once per call id. `getWorkspace` waits for as long as that plugin is not serving, and
 * `onWorkspaceChanged` delivers the whole workspace again after every resubscription.
 *
 * The session and usage-limit members are calls to the `dia-runs` plugin, with the pane id as the
 * run id; the model list members are calls to the `dia-agent-adapters` plugin. A session command
 * keeps its call id across resends, so `dia-runs` applies it once.
 */
const encodeCreateTab = Schema.encodeSync(Schema.toCodecJson(CreateTabRequest))
const decodeWorkspace = Schema.decodeUnknownSync(Schema.toCodecJson(Workspace))
const decodeRemovalProgress = Schema.decodeUnknownSync(Schema.toCodecJson(RemovalProgress))
const decodeImportable = Schema.decodeUnknownSync(
  Schema.toCodecJson(Schema.Array(ImportableSession))
)
const decodeProblems = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(WorkspaceProblem)))
const reasonOf = (error: unknown): string => (error as { readonly reason: string }).reason
const encodeActivities = Schema.encodeSync(Schema.Array(ActivityInfo))
const encodeActivityNotFound = Schema.encodeSync(ActivityNotFound)
const encodePluginCallError = Schema.encodeSync(PluginCallError)
const encodeSubscriptionEnd = Schema.encodeSync(PluginSubscriptionEnd)
const isPluginCallError = Schema.is(PluginCallError)
const untilServed = (error: unknown): boolean =>
  !isPluginCallError(error) || error._tag === 'PluginNotServing'

export const makeHostApi = (deps: HostApiDeps): HostApi => {
  const reloadListeners = new Set<(paneId: string) => void>()
  const eventListeners = new Set<(event: IpcEvent) => void>()
  const paneFrameListeners = new Set<(frame: PaneEventFrame) => void>()
  const paneCreateFailedListeners = new Set<
    (event: { readonly paneId: string; readonly reason: string }) => void
  >()
  const cursors = Ref.makeUnsafe<Record<string, number>>({})

  const dispatch = (event: IpcEvent): void => {
    for (const listener of eventListeners) listener(event)
  }

  const query = <A>(call: (client: DiaRpcClient) => Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(
      deps.client.pipe(Effect.flatMap(call), Effect.retry(resendSchedule), Effect.orDie)
    )

  const consume = Effect.gen(function* () {
    const connectedBefore = yield* Ref.make(false)

    const handleFrame = (frame: EventFrame): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (frame._tag === 'PaneEvent') {
          yield* Ref.update(cursors, (current) => ({ ...current, [frame.paneId]: frame.seq }))
          for (const listener of paneFrameListeners) listener(frame)
          dispatch(frame.event)
        } else if (frame._tag === 'GlobalEvent') {
          dispatch(frame.event)
        } else {
          yield* Ref.update(cursors, (current) => {
            const { [frame.paneId]: _dropped, ...rest } = current
            return rest
          })
          for (const listener of reloadListeners) listener(frame.paneId)
        }
      })

    const refreshAfterReconnect = Effect.gen(function* () {
      const reconnecting = yield* Ref.getAndSet(connectedBefore, true)
      if (!reconnecting) return
      dispatch(ActivitiesChanged.make({}))
    })

    const subscribeOnce = Effect.gen(function* () {
      const client = yield* deps.client
      yield* refreshAfterReconnect
      const current = yield* Ref.get(cursors)
      yield* client.SubscribeEvents({ cursors: current }).pipe(Stream.runForEach(handleFrame))
    })

    yield* subscribeOnce.pipe(
      Effect.catch((error) =>
        Effect.sync(() => deps.warn('Host event stream dropped; resubscribing', error))
      ),
      Effect.repeat(Schedule.spaced(RESUBSCRIBE_INTERVAL))
    )
  })

  void Effect.runFork(consume)

  const subscribePlugin = (
    plugin: string,
    tag: string,
    payload: unknown,
    onValue: (value: unknown) => void,
    onEnd: (end: PluginSubscriptionEndJson) => void
  ): (() => void) => {
    const subscribeOnce = Effect.gen(function* () {
      const client = yield* deps.client
      yield* client
        .SubscribePlugin({ plugin, tag, payload })
        .pipe(Stream.runForEach((value) => Effect.sync(() => onValue(value))))
      return PluginSubscriptionDone.make({})
    }).pipe(
      Effect.catchTag(
        ['PluginNotServing', 'PluginCallInvalid', 'PluginCallFailed'],
        (error): Effect.Effect<PluginSubscriptionEnd> =>
          Effect.succeed(PluginSubscriptionFailure.make({ error }))
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          deps.warn('Plugin subscription dropped; resubscribing', { plugin, tag, error })
        )
      ),
      Effect.retry(Schedule.spaced(RESUBSCRIBE_INTERVAL)),
      Effect.flatMap((end) => Effect.sync(() => onEnd(encodeSubscriptionEnd(end))))
    )
    const fiber = Effect.runFork(subscribeOnce)
    return () => void Effect.runFork(Fiber.interrupt(fiber))
  }

  const callIn = (
    plugin: string,
    tag: string,
    payload: unknown,
    resendWhile: (error: unknown) => boolean = untilServed
  ) => {
    const id = deps.newRequestId()
    let sent = false
    return deps.client.pipe(
      Effect.flatMap((client) =>
        Effect.suspend(() => {
          const call = { id, resent: sent }
          sent = true
          return client.CallPlugin({ plugin, tag, payload, call })
        })
      ),
      Effect.retry({
        schedule: resendSchedule,
        while: resendWhile
      })
    )
  }

  const callResult = (call: ReturnType<typeof callIn>): Promise<PluginCallResultJson> =>
    Effect.runPromise(
      call.pipe(
        Effect.map((value): PluginCallResultJson => ({ _tag: 'Success', value })),
        Effect.catchTag(
          ['PluginNotServing', 'PluginCallInvalid', 'PluginCallFailed'],
          (error): Effect.Effect<PluginCallResultJson> =>
            Effect.succeed({ _tag: 'Failure', error: encodePluginCallError(error) })
        ),
        Effect.orDie
      )
    )

  const callRuns = (tag: string, payload: unknown) => callIn(RUNS_PLUGIN, tag, payload)

  const runCommand = (tag: string, payload: Record<string, unknown>): void => {
    void Effect.runPromise(
      callRuns(tag, payload).pipe(
        Effect.catch((error) => Effect.sync(() => deps.warn(`Command ${tag} failed`, error)))
      )
    )
  }

  const queryIn = <A>(
    plugin: string,
    tag: string,
    payload: Record<string, unknown> = {}
  ): Promise<A> =>
    Effect.runPromise(
      callIn(plugin, tag, payload).pipe(
        Effect.map((value) => value as A),
        Effect.orDie
      )
    )

  const followIn =
    <A>(plugin: string, tag: string) =>
    (listener: (value: A) => void, payload: Record<string, unknown> = {}): (() => void) => {
      const follow = Effect.gen(function* () {
        const client = yield* deps.client
        yield* client
          .SubscribePlugin({ plugin, tag, payload })
          .pipe(Stream.runForEach((value) => Effect.sync(() => listener(value as A))))
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => deps.warn(`Following ${tag} dropped; resubscribing`, error))
        ),
        Effect.retry({ schedule: Schedule.spaced(RESUBSCRIBE_INTERVAL), while: untilServed }),
        Effect.catch((error) => Effect.sync(() => deps.warn(`Stopped following ${tag}`, error)))
      )
      const fiber = Effect.runFork(follow)
      return () => void Effect.runFork(Fiber.interrupt(fiber))
    }

  const followAdapters = <A>(tag: string) => followIn<A>(AGENT_ADAPTERS_PLUGIN, tag)

  const callWorkspace = (
    tag: string,
    payload: unknown = {},
    resendWhile: (error: unknown) => boolean = untilServed
  ) => callIn(WORKSPACE_PLUGIN, tag, payload, resendWhile)

  const workspaceCommand = (tag: string, payload: Record<string, unknown>): void => {
    void Effect.runPromise(
      callWorkspace(tag, payload).pipe(
        Effect.catch((error) => Effect.sync(() => deps.warn(`Command ${tag} failed`, error)))
      )
    )
  }

  const reasonOfRefusal = (tag: string, payload: unknown): Promise<string | null> =>
    Effect.runPromise(
      callWorkspace(tag, payload).pipe(
        Effect.as<string | null>(null),
        Effect.catchTag('PluginCallFailed', (failed) => Effect.succeed(reasonOf(failed.error))),
        Effect.orDie
      )
    )

  const getWorkspace = () =>
    Effect.runPromise(
      callWorkspace('GetWorkspace').pipe(
        Effect.retry({
          schedule: Schedule.spaced(RESUBSCRIBE_INTERVAL),
          while: (error) => isPluginCallError(error) && error._tag === 'PluginNotServing'
        }),
        Effect.map(decodeWorkspace),
        Effect.orDie
      )
    )

  const subscribeTo = <E extends IpcEvent['_tag']>(
    tag: E,
    listener: (event: Extract<IpcEvent, { _tag: E }>) => void
  ): (() => void) => {
    const wrapped = (event: IpcEvent): void => {
      if (event._tag === tag) listener(event as Extract<IpcEvent, { _tag: E }>)
    }
    eventListeners.add(wrapped)
    return () => eventListeners.delete(wrapped)
  }

  return {
    plugins: {
      list: () => query((client) => client.ListPlugins()),
      load: (name) => query((client) => client.LoadPlugin({ name })),
      unload: (name) => query((client) => client.UnloadPlugin({ name })),
      setOverride: (name, directory) =>
        query((client) => client.SetPluginOverride({ name, directory })),
      clearOverride: (name) => query((client) => client.ClearPluginOverride({ name })),
      readRendererBundle: (name) => query((client) => client.ReadRendererBundle({ name })),
      onStatusChanged: (listener) => subscribeTo('PluginStatusChanged', listener),
      call: (plugin, tag, payload) =>
        callResult(callIn(plugin, tag, payload, (error) => !isPluginCallError(error))),
      callWhenServed: (plugin, tag, payload) => callResult(callIn(plugin, tag, payload)),
      subscribe: subscribePlugin
    },
    models: {
      get: (adapter) =>
        queryIn<ModelCatalogSnapshotJson>(AGENT_ADAPTERS_PLUGIN, 'GetModels', { adapter }),
      onChanged: (adapter, listener) =>
        followAdapters<ModelCatalogSnapshotJson>('FollowModels')(listener, { adapter })
    },
    activities: {
      list: () => query((client) => client.ListActivities().pipe(Effect.map(encodeActivities))),
      run: (plugin, id) =>
        query((client) =>
          client.RunActivity({ plugin, id }).pipe(
            Effect.as<ActivityNotFoundJson | null>(null),
            Effect.catchTag('ActivityNotFound', (error) =>
              Effect.succeed(encodeActivityNotFound(error))
            )
          )
        ),
      onChanged: (listener) => subscribeTo('ActivitiesChanged', () => listener())
    },
    workspaceProblems: {
      list: () =>
        Effect.runPromise(
          callWorkspace('ListWorkspaceProblems').pipe(
            Effect.map(decodeProblems),
            Effect.catchTag('PluginCallFailed', (failed) =>
              Effect.as(
                Effect.logWarning('Could not list the workspace problems', {
                  reason: reasonOf(failed.error)
                }),
                []
              )
            ),
            Effect.orDie
          )
        ),
      deleteRow: (row) => reasonOfRefusal('DeleteUnreadableRow', row),
      resolveImportConflict: (agentId, resolution) =>
        reasonOfRefusal('ResolveImportConflict', { agentId, resolution })
    },
    sendMessage: (paneId, text, mode, attachments) =>
      runCommand('SendMessage', {
        runId: paneId,
        text,
        mode,
        ...(attachments !== undefined && attachments.length > 0 ? { attachments } : {})
      }),
    editQueuedMessage: (paneId, messageId, text, attachments) =>
      runCommand('EditQueuedMessage', {
        runId: paneId,
        messageId,
        text,
        ...(attachments !== undefined ? { attachments } : {})
      }),
    removeQueuedMessage: (paneId, messageId) =>
      runCommand('RemoveQueuedMessage', { runId: paneId, messageId }),
    sendQueuedMessageNow: (paneId, messageId) =>
      runCommand('SendQueuedMessageNow', { runId: paneId, messageId }),
    setThinkingLevel: (paneId, level) => workspaceCommand('SetThinkingLevel', { paneId, level }),
    setPermissionMode: (paneId, mode) => workspaceCommand('SetPermissionMode', { paneId, mode }),
    setModel: (paneId, model) => workspaceCommand('SetModel', { paneId, model }),
    interrupt: (paneId) => runCommand('InterruptRun', { runId: paneId }),
    resumeParkedAgent: (paneId) => runCommand('ResumeParkedRun', { runId: paneId }),
    rewindToCheckpoint: (paneId, messageUuid, resumeAnchorUuid) =>
      runCommand('RewindToCheckpoint', {
        runId: paneId,
        messageUuid,
        ...(resumeAnchorUuid !== undefined ? { resumeAnchorUuid } : {})
      }),
    getWorkspace,
    registerProject: (projectId, directory) =>
      Effect.runPromise(
        callWorkspace('RegisterProject', { projectId, directory }).pipe(
          Effect.as<RegisterProjectRefusal | null>(null),
          Effect.catchTag('PluginCallFailed', (failed) =>
            Effect.succeed(failed.error as RegisterProjectRefusal)
          ),
          Effect.orDie
        )
      ),
    listImportableSessions: (projectId) =>
      Effect.runPromise(
        callWorkspace('ListImportableSessions', { projectId }).pipe(
          Effect.map(decodeImportable),
          Effect.catchTag('PluginCallFailed', () => Effect.succeed(null)),
          Effect.orDie
        )
      ),
    importSessions: (projectId, sessionIds) =>
      Effect.runPromise(
        callWorkspace(
          'ImportSessions',
          { projectId, sessionIds },
          (error) => isPluginCallError(error) && error._tag === 'PluginNotServing'
        ).pipe(
          Effect.map((added) => added as number),
          Effect.catchTag('PluginCallFailed', () => Effect.succeed(null))
        )
      ),
    moveProject: (projectId, toIndex) => workspaceCommand('MoveProject', { projectId, toIndex }),
    removeProject: (projectId, force, onProgress) =>
      Effect.runPromise(
        deps.client.pipe(
          Effect.flatMap((client) =>
            client
              .SubscribePlugin({
                plugin: WORKSPACE_PLUGIN,
                tag: 'RemoveProject',
                payload: { projectId, force }
              })
              .pipe(
                Stream.runForEach((progress) =>
                  Effect.sync(() => onProgress(decodeRemovalProgress(progress)))
                )
              )
          ),
          Effect.catchTag('PluginCallFailed', () =>
            Effect.logInfo('The project to remove was already gone', { projectId })
          )
        )
      ),
    createTab: (request) => {
      void Effect.runPromise(
        callWorkspace('CreateTab', encodeCreateTab(request)).pipe(
          Effect.catchTag('PluginCallFailed', (failed) =>
            Effect.sync(() => {
              const refused = failed.error as { readonly paneId: string; readonly reason: string }
              for (const listener of paneCreateFailedListeners) listener(refused)
            })
          ),
          Effect.catch((error) => Effect.sync(() => deps.warn('Command CreateTab failed', error)))
        )
      )
    },
    archiveTab: (paneId) => reasonOfRefusal('ArchiveTab', { paneId }),
    deleteTab: (paneId) => reasonOfRefusal('DeleteTab', { paneId }),
    unarchiveTab: (paneId) => reasonOfRefusal('UnarchiveTab', { paneId }),
    renameTab: (paneId, name) => workspaceCommand('RenameTab', { paneId, name }),
    selectTab: (paneId) => workspaceCommand('SelectTab', { paneId }),
    getPaneChat: (paneId) =>
      query((client) =>
        client
          .GetPaneChat({ paneId })
          .pipe(
            Effect.tap((snapshot) =>
              Ref.update(cursors, (current) =>
                (current[paneId] ?? 0) >= snapshot.seq
                  ? current
                  : { ...current, [paneId]: snapshot.seq }
              )
            )
          )
      ),
    pickDirectory: (startIn) => deps.pickDirectory(startIn ?? null),
    storedSettings: () => query((client) => client.GetStoredSettings()),
    getProjectsFolder: () => query((client) => client.GetProjectsFolder()),
    setProjectsFolder: (folder) => query((client) => client.SetProjectsFolder({ folder })),
    clearProjectsFolder: () => query((client) => client.ClearProjectsFolder()),
    onHistoryReloadRequested: (listener) => {
      reloadListeners.add(listener)
      return () => reloadListeners.delete(listener)
    },
    onPaneEvent: (listener) => {
      paneFrameListeners.add(listener)
      return () => paneFrameListeners.delete(listener)
    },
    onWorkspaceChanged: (listener) =>
      followIn<unknown>(
        WORKSPACE_PLUGIN,
        'FollowWorkspace'
      )((update) =>
        listener({ workspace: decodeWorkspace((update as { workspace: unknown }).workspace) })
      ),
    onWorkspaceSaveStatusChanged: (listener) =>
      followIn<{ readonly problem: string | null }>(WORKSPACE_PLUGIN, 'FollowSaveStatus')(listener),
    onPaneCreateFailed: (listener) => {
      paneCreateFailedListeners.add(listener)
      return () => paneCreateFailedListeners.delete(listener)
    },
    onAttentionChanged: (listener) => subscribeTo('PaneAttentionChanged', listener),
    onRewoundToCheckpoint: (listener) => subscribeTo('PaneRewoundToCheckpoint', listener),
    onRewindFailed: (listener) => subscribeTo('PaneRewindFailed', listener)
  }
}
