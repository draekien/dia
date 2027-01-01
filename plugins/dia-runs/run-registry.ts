import type { AgentBackend, SessionEnd } from '@dia-plugin/dia-agent-adapters/backend'
import type { AgentAdapter } from '@dia-plugin/dia-agent-adapters/registry'
import type {
  Attachment,
  PermissionMode,
  SessionId,
  ThinkingLevel
} from '@dia-plugin/dia-agent-adapters/session'
import {
  Attention,
  EMPTY_MESSAGE_QUEUE,
  type Parking,
  type PermissionRules,
  type SendMode,
  type SessionToolOptions
} from '@dia-plugin/dia-agent-adapters/session'
import type { SessionAdditions } from '@dia-plugin/dia-meta/contract'
import * as PaneEvents from '@dia-plugin/dia-run-events/events'
import type { RunEvents } from '@dia-plugin/dia-run-events/run-events'
import type { PaneConfig } from '@dia-plugin/dia-workspace/workspace'
import {
  type WorktreeCreateError,
  type WorktreeInfo,
  WorktreeReattachError,
  type Worktrees
} from '@dia-plugin/dia-worktrees/worktrees'
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  HashSet,
  Option,
  PubSub,
  Queue,
  Ref,
  Result,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import { type LiveRunHandle, startLiveRun } from './live-run'
import { cwdOf, type RunRow, type RunRows, type StoredSpec } from './run-rows'
import type { RunTools } from './run-tools'
import {
  type RunAnswer,
  type RunChange,
  RunDeleted,
  type RunDirectory,
  RunEndingError,
  type RunHoldOptions,
  type RunLifecycleHook,
  RunNotFoundError,
  RunPermissionModeChanged,
  type RunRequest,
  RunSessionChanged,
  type RunSpec,
  type Runs,
  RunTabRequested,
  type StartRunOptions,
  type TabPlacement
} from './runs'
import { setUpWorktreeTab } from './tab-setup'

const SESSION_NOT_FOUND_NOTICE =
  "This tab's conversation could not be found. Send your message again to start a new conversation."
const INTERRUPTED_NOTICE = 'The turn was interrupted before it started. Send your message again.'
const WORKTREES_NOT_LOADED = 'Load the worktrees plugin to resume this run'
const APPEND_RETRIES = 3

const isPaneSignal = Schema.is(PaneEvents.PaneSignal)

/** What {@link makeRunRegistry} reads at the time of each use, so a reload of a provider applies. */
export interface RunRegistryDeps {
  readonly rows: RunRows
  readonly backendOf: (id: string) => Effect.Effect<AgentBackend>
  readonly adapters: Effect.Effect<ReadonlyArray<AgentAdapter>>
  readonly runEvents: Effect.Effect<Option.Option<RunEvents>>
  readonly gitOps: Effect.Effect<Option.Option<Worktrees>>
  readonly pathExists: (path: string) => Effect.Effect<boolean>
  readonly workspacePrompt: (directory: string) => Effect.Effect<string>
  readonly additions: Effect.Effect<SessionAdditions>
  readonly promptLines: (input: {
    readonly runId: string
    readonly directory: string
  }) => Effect.Effect<ReadonlyArray<string>>
  readonly sessionTools: RunTools['sessionTools']
  readonly usageLimitResume: Effect.Effect<Parking.UsageLimitResume>
  readonly newRunId: Effect.Effect<string>
  readonly defaultSelection: Runs['defaultSelection']
}

interface RunEntry {
  readonly config: PaneConfig
  readonly handle: LiveRunHandle
  readonly repark: (mode: Parking.UsageLimitResume) => Effect.Effect<void>
  readonly idle: Effect.Effect<void>
  readonly stop: Effect.Effect<boolean>
  readonly scope: Scope.Closeable
  readonly endOutbound: Effect.Effect<unknown>
  readonly subscriber: Fiber.Fiber<void>
  readonly closed: Deferred.Deferred<void>
  readonly tabDirectory: Option.Option<RunDirectory>
}

interface RunActivity {
  readonly running: boolean
  readonly backgroundTasks: number
}

const IDLE: RunActivity = { running: false, backgroundTasks: 0 }

const isBusy = (activity: RunActivity) => activity.running || activity.backgroundTasks > 0

const sameIds = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  left.length === right.length && left.every((id, index) => id === right[index])

const withStoredScope = (spec: RunSpec, row: RunRow): RunSpec => ({
  ...spec,
  backend: row.spec.backend,
  ...(spec.labels === undefined && row.spec.labels !== undefined
    ? { labels: row.spec.labels }
    : {}),
  ...(spec.context === undefined && row.spec.context !== undefined
    ? { context: row.spec.context }
    : {}),
  ...(spec.systemPromptAppend === undefined && row.spec.systemPromptAppend !== undefined
    ? { systemPromptAppend: row.spec.systemPromptAppend }
    : {}),
  ...(spec.permissions === undefined && row.spec.permissions !== undefined
    ? { permissions: row.spec.permissions }
    : {})
})

const directoryOfRow = (row: RunRow): RunDirectory => ({
  runId: row.runId,
  projectDirectory: row.spec.sourceCwd,
  directory: cwdOf(row.spec),
  worktree: Option.fromNullishOr(row.spec.worktree)
})

const specOfRow = (row: RunRow): RunSpec => ({
  runId: row.runId,
  sourceCwd: row.spec.sourceCwd,
  model: row.spec.model,
  backend: row.spec.backend,
  thinkingLevel: row.spec.thinkingLevel,
  permissionMode: row.spec.permissionMode,
  worktree: row.spec.worktree === null ? undefined : { _tag: 'Reattach', info: row.spec.worktree },
  resume: row.sessionId,
  ...(row.spec.labels === undefined ? {} : { labels: row.spec.labels }),
  ...(row.spec.context === undefined ? {} : { context: row.spec.context }),
  ...(row.spec.systemPromptAppend === undefined
    ? {}
    : { systemPromptAppend: row.spec.systemPromptAppend }),
  ...(row.spec.permissions === undefined ? {} : { permissions: row.spec.permissions })
})

const withPermissions = (
  tools: Option.Option<SessionToolOptions>,
  permissions: PermissionRules | undefined
): Option.Option<SessionToolOptions> => {
  if (permissions === undefined) return tools
  const base = Option.getOrElse(
    tools,
    (): SessionToolOptions => ({
      permissions: { allow: [], ask: [], deny: [] },
      mcpServers: {},
      skills: []
    })
  )
  return Option.some({
    ...base,
    permissions: {
      allow: [...base.permissions.allow, ...permissions.allow],
      ask: [...base.permissions.ask, ...permissions.ask],
      deny: [...base.permissions.deny, ...permissions.deny]
    }
  })
}

/** The parts in order, separated by a blank line; an empty or absent part is left out. */
const appendedPrompt = (...parts: ReadonlyArray<string | undefined>): string =>
  parts.filter(Boolean).join('\n\n')

/**
 * Builds the run service `dia-runs` provides (`runs`), the recovery it runs once it has provided
 * it (`normaliseWaiting`: marks every stored run that is not live and waited on the user `idle`; call it
 * once at startup. `recover(adapter)`: resumes each run of adapter `adapter` whose row says a turn was in
 * progress, leaving alone a run that is already live, such as one started since the service was
 * provided; call it once per registration of the adapter), and
 * `setUsageLimitResume`, which re-parks every parked run under a new mode. Every live run lives in
 * a scope of its own; closing the calling scope ends them all without changing their rows, so a
 * later start resumes their turns.
 */
export const makeRunRegistry = Effect.fn('RunRegistry.make')(function* (deps: RunRegistryDeps) {
  const { rows } = deps
  const entriesRef = yield* Ref.make<ReadonlyMap<string, RunEntry>>(new Map())
  const requestsRef = yield* SubscriptionRef.make<ReadonlyMap<string, Attention.UserInputRequest>>(
    new Map()
  )
  const activityRef = yield* SubscriptionRef.make<ReadonlyMap<string, RunActivity>>(new Map())
  const changes = yield* PubSub.unbounded<RunChange>()
  const openLock = yield* Semaphore.make(1)
  const hooksRef = yield* Ref.make<ReadonlyArray<RunLifecycleHook>>([])
  const endingRef = yield* Ref.make(HashSet.empty<string>())
  const isEnding = (runId: string) => Effect.map(Ref.get(endingRef), HashSet.has(runId))

  const appendSignal = Effect.fnUntraced(function* (runId: string, event: PaneEvents.PaneEvent) {
    if (!isPaneSignal(event)) {
      return yield* Effect.logWarning('Dropped a run event that is not a pane signal', {
        runId,
        event: event._tag
      })
    }
    const provided = yield* deps.runEvents
    if (Option.isNone(provided)) {
      return yield* Effect.logWarning('No run event log; a run event was not stored', {
        runId,
        event: event._tag
      })
    }
    yield* provided.value.append(runId, [{ event }]).pipe(
      Effect.retry({ times: APPEND_RETRIES, schedule: Schedule.exponential(Duration.millis(20)) }),
      Effect.catch((cause) =>
        Effect.logError('Could not store a run event', { runId, event: event._tag, cause })
      )
    )
  })

  const setRequest = (runId: string, request: Option.Option<Attention.UserInputRequest>) =>
    SubscriptionRef.update(requestsRef, (current) => {
      const next = new Map(current)
      if (Option.isSome(request)) next.set(runId, request.value)
      else next.delete(runId)
      return next
    })

  const setActivity = (runId: string, change: Partial<RunActivity>) =>
    SubscriptionRef.update(activityRef, (current) =>
      new Map(current).set(runId, { ...(current.get(runId) ?? IDLE), ...change })
    )

  const dropActivity = (runId: string) =>
    SubscriptionRef.update(activityRef, (current) => {
      const next = new Map(current)
      next.delete(runId)
      return next
    })

  const teardown = Effect.fn('RunRegistry.teardown')(function* (runId: string) {
    const entry = yield* Ref.modify(entriesRef, (current) => {
      const found = current.get(runId)
      if (found === undefined) return [undefined, current]
      const next = new Map(current)
      next.delete(runId)
      return [found, next]
    })
    if (entry === undefined) return
    yield* entry.stop
    yield* Deferred.succeed(entry.closed, undefined)
    yield* setRequest(runId, Option.none())
    yield* dropActivity(runId)
    yield* Effect.logInfo('Closing a run', { runId })
    yield* entry.endOutbound
    yield* Fiber.join(entry.subscriber)
    yield* Scope.close(entry.scope, Exit.void)
  })

  const deleteRow = Effect.fn('RunRegistry.deleteRow')(function* (runId: string) {
    const row = yield* rows.get(runId)
    yield* rows.remove(runId)
    if (Option.isNone(row)) return
    yield* PubSub.publish(
      changes,
      RunDeleted.make({ runId, sourceDirectory: row.value.spec.sourceCwd })
    )
  })

  const provision = Effect.fn('RunRegistry.provision')(function* (spec: RunSpec) {
    const projectConfig: PaneConfig = {
      paneId: spec.runId,
      cwd: spec.sourceCwd,
      model: spec.model,
      backend: spec.backend,
      thinkingLevel: spec.thinkingLevel,
      permissionMode: spec.permissionMode
    }
    const request = spec.worktree
    if (request === undefined) return { config: projectConfig, setup: undefined }
    const gitOps = yield* deps.gitOps
    if (Option.isNone(gitOps)) {
      if (request._tag === 'Reattach') {
        return yield* new WorktreeReattachError({
          paneId: spec.runId,
          path: request.info.path,
          cause: WORKTREES_NOT_LOADED
        })
      }
      yield* Effect.logWarning(
        'Opening the run in the project directory because the worktrees plugin is not loaded',
        { runId: spec.runId, cwd: spec.sourceCwd }
      )
      return { config: projectConfig, setup: undefined }
    }
    const acquire: Effect.Effect<WorktreeInfo, WorktreeCreateError | WorktreeReattachError> =
      request._tag === 'Create'
        ? gitOps.value.createWorktree(
            spec.sourceCwd,
            { paneId: spec.runId, label: request.label },
            Option.none(),
            request.base
          )
        : gitOps.value.reattachWorktree(request.info, spec.runId)
    const setup = yield* setUpWorktreeTab({
      paneId: spec.runId,
      sourceRepo: spec.sourceCwd,
      reattach: request._tag === 'Reattach',
      gitOps: gitOps.value,
      acquire,
      emit: (event) => appendSignal(spec.runId, event)
    })
    const config: PaneConfig = {
      ...projectConfig,
      cwd: setup.worktree.path,
      worktree: setup.worktree
    }
    return { config, setup }
  })

  const storedSpec = (spec: RunSpec, config: PaneConfig): StoredSpec => ({
    sourceCwd: spec.sourceCwd,
    model: config.model,
    backend: config.backend,
    thinkingLevel: config.thinkingLevel,
    permissionMode: config.permissionMode,
    worktree: config.worktree ?? null,
    ...(spec.labels === undefined ? {} : { labels: spec.labels }),
    ...(spec.context === undefined ? {} : { context: spec.context }),
    ...(spec.systemPromptAppend === undefined
      ? {}
      : { systemPromptAppend: spec.systemPromptAppend }),
    ...(spec.permissions === undefined ? {} : { permissions: spec.permissions })
  })

  const recordFor = Effect.fnUntraced(function* (
    config: PaneConfig,
    resume: Option.Option<SessionId>
  ) {
    const provided = yield* deps.runEvents
    if (Option.isNone(provided)) {
      yield* Effect.logError('No run event log; the run is not recorded', { runId: config.paneId })
      return () => Effect.void
    }
    yield* provided.value.seed(config.paneId)
    return yield* provided.value.record({ runId: config.paneId, cwd: config.cwd, resume })
  })

  const isNewDirectory = Effect.fnUntraced(function* (spec: RunSpec, prior: Option.Option<RunRow>) {
    if (spec.worktree?._tag === 'Create') return true
    if (spec.worktree?._tag === 'Reattach' && !(yield* deps.pathExists(spec.worktree.info.path))) {
      return true
    }
    if (Option.isNone(prior)) return Option.isNone(spec.resume)
    return prior.value.directoryCreated
  })

  const runScopedHooks = (
    hooks: ReadonlyArray<RunLifecycleHook>,
    call: (hook: RunLifecycleHook) => Effect.Effect<void, never, Scope.Scope>,
    scope: Scope.Scope,
    failure: string,
    runId: string
  ) =>
    Effect.forEach(
      hooks,
      (hook) =>
        call(hook).pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.catchCause((cause) => Effect.logError(failure, { runId, cause }))
        ),
      { discard: true }
    )

  const runOpenedHooks = Effect.fnUntraced(function* (
    hooks: ReadonlyArray<RunLifecycleHook>,
    directory: RunDirectory,
    scope: Scope.Scope
  ) {
    yield* Effect.logInfo('Running the opened hooks of a run', {
      runId: directory.runId,
      hooks: hooks.length
    })
    yield* runScopedHooks(
      hooks,
      (hook) => hook.opened(directory),
      scope,
      'A run opened hook failed',
      directory.runId
    )
  })

  const runDirectoryCreated = Effect.fnUntraced(function* (
    directory: RunDirectory,
    scope: Scope.Scope
  ) {
    const hooks = yield* Ref.get(hooksRef)
    yield* Effect.logInfo('Running the directory-created hooks of a run', {
      runId: directory.runId,
      directory: directory.directory,
      hooks: hooks.length
    })
    yield* runScopedHooks(
      hooks,
      (hook) => hook.directoryCreated(directory),
      scope,
      'A run directory-created hook failed',
      directory.runId
    )
    if (hooks.length > 0) yield* rows.setDirectoryCreated(directory.runId, false)
  })

  const openRun = Effect.fn('RunRegistry.openRun')(function* (requested: RunSpec, hasTab: boolean) {
    if (yield* isEnding(requested.runId)) {
      return yield* new RunEndingError({ runId: requested.runId })
    }
    const existing = (yield* Ref.get(entriesRef)).get(requested.runId)
    if (existing !== undefined) {
      if (hasTab) yield* rows.setHasTab(requested.runId)
      return existing.config
    }
    const prior = yield* rows.get(requested.runId)
    const spec = Option.isSome(prior) ? withStoredScope(requested, prior.value) : requested
    if (Option.isSome(prior) && prior.value.spec.backend !== requested.backend) {
      yield* Effect.logWarning('Kept the stored adapter of a run instead of the requested one', {
        runId: requested.runId,
        stored: prior.value.spec.backend,
        requested: requested.backend
      })
    }
    if (Option.isSome(prior)) {
      yield* Effect.logDebug('Clearing the background tasks of an earlier process', {
        runId: spec.runId
      })
      yield* appendSignal(
        spec.runId,
        PaneEvents.PaneBackgroundTasksChanged.make({ paneId: spec.runId, tasks: [] })
      )
    }
    const directoryCreated = hasTab && (yield* isNewDirectory(spec, prior))
    const { config, setup } = yield* provision(spec)
    const scope = yield* Scope.make()
    yield* rows.upsert(spec.runId, storedSpec(spec, config), spec.resume, hasTab)
    const runId = spec.runId

    const start = Effect.gen(function* () {
      const record = yield* recordFor(config, spec.resume)
      return yield* startLiveRun({
        config,
        resume: spec.resume,
        record,
        usageLimitResume: deps.usageLimitResume,
        onStatus: (status) =>
          Effect.andThen(
            setActivity(runId, { running: status === 'running' }),
            rows.setStatus(runId, status)
          ),
        onBackgroundTasks: (backgroundTasks) => setActivity(runId, { backgroundTasks }),
        onSessionChanged: (sessionId) =>
          rows
            .setSessionId(runId, sessionId)
            .pipe(
              Effect.andThen(
                PubSub.publish(
                  changes,
                  RunSessionChanged.make({ runId, sessionId: Option.getOrNull(sessionId) })
                )
              )
            ),
        onPermissionModeChanged: (mode) =>
          Effect.gen(function* () {
            const row = yield* rows.get(runId)
            if (Option.isSome(row)) {
              yield* rows.setSpec(runId, { ...row.value.spec, permissionMode: mode })
            }
            yield* PubSub.publish(changes, RunPermissionModeChanged.make({ runId, mode }))
          }),
        open: (emit) =>
          Effect.gen(function* () {
            const backend = yield* deps.backendOf(config.backend)
            const additions = yield* deps.additions
            const tools = yield* deps.sessionTools({
              runId,
              project: spec.sourceCwd,
              labels: spec.labels ?? [],
              context: spec.context
            })
            return yield* backend.openSession({
              config,
              resume: spec.resume,
              emit,
              ...additions,
              systemPromptAppend: appendedPrompt(
                additions.systemPromptAppend,
                ...(yield* deps.promptLines({ runId, directory: config.cwd })),
                spec.systemPromptAppend,
                yield* deps.workspacePrompt(config.cwd)
              ),
              tools: withPermissions(tools, spec.permissions)
            })
          })
      })
    }).pipe(Effect.provideService(Scope.Scope, scope))
    const started = yield* setup === undefined ? start : setup.startSession(start)

    const subscriber = yield* Effect.forkDetach(
      started.drain((event) => appendSignal(runId, event))
    )
    yield* started.request.pipe(
      Stream.runForEach((request) => setRequest(runId, request)),
      Effect.forkIn(scope)
    )
    const closed = yield* Deferred.make<void>()
    const directory: RunDirectory = {
      runId,
      projectDirectory: spec.sourceCwd,
      directory: config.cwd,
      worktree: Option.fromUndefinedOr(config.worktree)
    }
    const tabDirectory = hasTab ? Option.some(directory) : Option.none<RunDirectory>()
    const entry: RunEntry = {
      config,
      handle: started.handle,
      repark: started.repark,
      idle: started.idle,
      stop: started.stop,
      scope,
      endOutbound: Queue.end(started.outbound),
      subscriber,
      closed,
      tabDirectory
    }
    yield* Ref.update(entriesRef, (current) => new Map(current).set(runId, entry))

    const ended = Effect.fnUntraced(function* (end: SessionEnd) {
      if (end._tag === 'SessionNotFound') {
        yield* Effect.logWarning('Run session not found; cleared the run session', {
          runId,
          sessionId: end.sessionId
        })
        yield* rows.setSessionId(runId, Option.none())
        yield* PubSub.publish(changes, RunSessionChanged.make({ runId, sessionId: null }))
        yield* started.publish(
          PaneEvents.PaneMessageQueueChanged.make({ paneId: runId, ...EMPTY_MESSAGE_QUEUE })
        )
        yield* started.handle.markErrored({ message: SESSION_NOT_FOUND_NOTICE })
        if (setup !== undefined) yield* setup.failSession(SESSION_NOT_FOUND_NOTICE)
      } else {
        yield* Effect.logError('A run session ended unexpectedly', { runId, reason: end.reason })
        yield* started.handle.markCrashed({
          message: `Pane session ended unexpectedly: ${end.reason}`
        })
      }
      yield* rows.setStatus(runId, 'idle')
      yield* teardown(runId)
    })

    yield* started.session.ended.pipe(
      Effect.map(Option.some),
      Effect.raceFirst(Deferred.await(closed).pipe(Effect.as(Option.none<SessionEnd>()))),
      Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: ended })),
      Effect.forkDetach
    )

    if (hasTab) yield* runOpenedHooks(yield* Ref.get(hooksRef), directory, scope)
    if (directoryCreated) yield* runDirectoryCreated(directory, scope)

    if (Option.isSome(prior) && prior.value.status === 'running') {
      if (Option.isSome(spec.resume)) {
        yield* setActivity(runId, { running: true })
        yield* started.handle.continueTurn
      } else yield* interruptedBeforeStart(runId)
    }
    return config
  })

  const interruptedBeforeStart = Effect.fnUntraced(function* (runId: string) {
    yield* Effect.logWarning('A turn was cut off before its session started', { runId })
    yield* rows.setStatus(runId, 'idle')
    yield* appendSignal(
      runId,
      PaneEvents.PaneAttentionChanged.make({
        paneId: runId,
        attention: Attention.Errored.make({ error: { message: INTERRUPTED_NOTICE } })
      })
    )
  })

  const open = (spec: RunSpec, hasTab: boolean) => openLock.withPermits(1)(openRun(spec, hasTab))

  const live = (runId: string) => Effect.map(Ref.get(entriesRef), (entries) => entries.get(runId))

  const ensureLive = Effect.fn('RunRegistry.ensureLive')(function* (runId: string) {
    const entry = yield* live(runId)
    if (entry !== undefined) return Option.some(entry)
    const row = yield* rows.get(runId)
    if (Option.isNone(row) || row.value.status === 'archived') {
      yield* Effect.logWarning('No run to open for a command', {
        runId,
        archived: Option.isSome(row)
      })
      return Option.none<RunEntry>()
    }
    const opened = yield* open(specOfRow(row.value), row.value.hasTab).pipe(Effect.result)
    if (Result.isFailure(opened) && opened.failure._tag === 'RunEndingError') {
      yield* Effect.logWarning('Left an ending run closed', { runId })
      return Option.none<RunEntry>()
    }
    if (Result.isFailure(opened)) {
      yield* Effect.logError('Failed to open a run', { runId, cause: opened.failure })
      yield* appendSignal(
        runId,
        PaneEvents.PaneAttentionChanged.make({
          paneId: runId,
          attention: Attention.Errored.make({
            error: { message: `Failed to resume pane: ${String(opened.failure)}` }
          })
        })
      )
      return Option.none<RunEntry>()
    }
    return Option.fromUndefinedOr(yield* live(runId))
  })

  const withLive =
    (command: string, opening: boolean) =>
    (runId: string, op: (handle: LiveRunHandle) => Effect.Effect<void>) =>
      Effect.gen(function* () {
        const entry = opening
          ? yield* ensureLive(runId)
          : Option.fromUndefinedOr(yield* live(runId))
        if (Option.isNone(entry)) {
          return yield* Effect.logWarning(`Dropped ${command} for a run that is not live`, {
            runId
          })
        }
        if (yield* isEnding(runId)) {
          return yield* Effect.logWarning(`Dropped ${command} for an ending run`, { runId })
        }
        yield* op(entry.value.handle).pipe(
          Effect.catchCause((cause) =>
            Effect.logError(`Failed to apply ${command}`, { runId, cause })
          )
        )
      })

  const updateSpec = (runId: string, patch: Partial<Omit<StoredSpec, 'backend'>>) =>
    Effect.flatMap(rows.get(runId), (row) =>
      Option.isSome(row) ? rows.setSpec(runId, { ...row.value.spec, ...patch }) : Effect.void
    )

  const answer = (runId: string, requestId: string, given: RunAnswer) =>
    withLive('answer', false)(runId, (handle) => {
      switch (given._tag) {
        case 'PermissionAnswer':
          return handle.resolvePermission(requestId, given.response)
        case 'QuestionAnswer':
          return handle.resolveQuestion(requestId, given.response)
        case 'PlanReviewAnswer':
          return handle.resolvePlanReview(requestId, given.approved)
      }
    })

  const start = Effect.fn('RunRegistry.start')(function* (options: StartRunOptions) {
    const runId = yield* deps.newRunId
    yield* open(
      {
        runId,
        sourceCwd: options.cwd,
        model: options.model,
        backend: options.backend,
        thinkingLevel: options.thinkingLevel,
        permissionMode: options.permissionMode,
        worktree: undefined,
        resume: Option.none(),
        ...(options.labels === undefined ? {} : { labels: options.labels }),
        ...(options.context === undefined ? {} : { context: options.context }),
        ...(options.systemPromptAppend === undefined
          ? {}
          : { systemPromptAppend: options.systemPromptAppend }),
        ...(options.permissions === undefined ? {} : { permissions: options.permissions })
      },
      false
    ).pipe(Effect.orDie)
    const text = options.text
    if (text !== undefined) {
      yield* withLive('start', false)(runId, (handle) =>
        setActivity(runId, { running: true }).pipe(
          Effect.andThen(handle.sendMessage(text, 'queue')),
          Effect.onError(() => setActivity(runId, { running: false }))
        )
      )
    }
    yield* Effect.logInfo('Started a run with no tab', {
      runId,
      cwd: options.cwd,
      sent: text !== undefined
    })
    return runId
  })

  const openInTab = Effect.fn('RunRegistry.openInTab')(function* (
    runId: string,
    placement?: TabPlacement
  ) {
    const row = yield* rows.get(runId)
    if (Option.isNone(row)) return yield* new RunNotFoundError({ runId })
    yield* rows.setHasTab(runId)
    yield* PubSub.publish(
      changes,
      RunTabRequested.make({
        runId,
        directory: cwdOf(row.value.spec),
        worktree: row.value.spec.worktree,
        projectDirectory: placement?.projectDirectory ?? row.value.spec.sourceCwd,
        select: placement?.select ?? true,
        ...(placement?.owner === undefined ? {} : { owner: placement.owner }),
        ...(placement?.name === undefined ? {} : { name: placement.name }),
        model: row.value.spec.model,
        backend: row.value.spec.backend,
        thinkingLevel: row.value.spec.thinkingLevel,
        permissionMode: row.value.spec.permissionMode,
        sessionId: Option.getOrNull(row.value.sessionId)
      })
    )
    yield* Effect.logInfo('Asked for a tab for a run', { runId })
  })

  const replayOpened = Effect.fnUntraced(function* (hook: RunLifecycleHook) {
    const threads = [...(yield* Ref.get(entriesRef)).values()].flatMap((entry) =>
      Option.toArray(Option.map(entry.tabDirectory, (directory) => ({ directory, entry })))
    )
    yield* Effect.forEach(
      threads,
      ({ directory, entry }) => runOpenedHooks([hook], directory, entry.scope),
      { discard: true }
    )
    yield* Effect.logInfo('Replayed the opened hook for live threads', { runs: threads.length })
  })

  const addLifecycleHook = (hook: RunLifecycleHook) =>
    openLock.withPermits(1)(
      Effect.acquireRelease(
        Ref.update(hooksRef, (hooks) => [...hooks, hook]).pipe(
          Effect.andThen(Effect.logInfo('Added a run lifecycle hook'))
        ),
        () =>
          Ref.update(hooksRef, (hooks) => {
            const index = hooks.indexOf(hook)
            return index === -1 ? hooks : [...hooks.slice(0, index), ...hooks.slice(index + 1)]
          }).pipe(Effect.andThen(Effect.logInfo('Removed a run lifecycle hook')))
      ).pipe(Effect.andThen(replayOpened(hook)))
    )

  const end = Effect.fn('RunRegistry.end')(function* (runId: string) {
    const row = yield* rows.get(runId)
    if (Option.isNone(row)) return yield* Effect.logWarning('No run to end', { runId })
    const first = yield* Effect.acquireRelease(
      Ref.modify(endingRef, (ending) =>
        HashSet.has(ending, runId) ? [false, ending] : [true, HashSet.add(ending, runId)]
      ),
      (added) => (added ? Ref.update(endingRef, HashSet.remove(runId)) : Effect.void)
    )
    if (!first) return yield* Effect.logInfo('The run is already ending', { runId })
    yield* openLock.withPermits(1)(teardown(runId))
    const directory = directoryOfRow(row.value)
    const hooks = yield* Ref.get(hooksRef)
    yield* Effect.logInfo('Running the ending hooks of a run', {
      runId,
      directory: directory.directory,
      hooks: hooks.length
    })
    yield* Effect.forEach(
      hooks,
      (hook) =>
        hook
          .ending(directory)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logError('A run ending hook failed', { runId, cause })
            )
          ),
      { discard: true }
    )
  })

  const holdRun = Effect.fn('RunRegistry.holdRun')(function* (
    runId: string,
    options?: RunHoldOptions
  ) {
    const entry = yield* live(runId)
    if (entry === undefined) {
      return yield* Effect.logWarning('Skipped a hold on a run that is not live', { runId })
    }
    yield* entry.handle.holdTurns
    const failure = options?.failure
    if (failure !== undefined) {
      yield* Effect.acquireRelease(entry.handle.markErrored({ message: failure }), () =>
        entry.handle.clearErrored(failure)
      )
    }
    yield* Effect.logInfo('Held a run', { runId, failed: failure !== undefined })
  })

  const closeAll = Effect.flatMap(Ref.get(entriesRef), (entries) =>
    Effect.forEach([...entries.keys()], teardown, { concurrency: 'unbounded', discard: true })
  )
  yield* Effect.addFinalizer(() => closeAll)

  const runs: Runs = {
    open: (spec) => open(spec, true),
    start,
    send: (runId: string, text: string, mode: SendMode, attachments?: ReadonlyArray<Attachment>) =>
      withLive('send', true)(runId, (handle) => handle.sendMessage(text, mode, attachments)),
    editQueued: (runId, messageId, text, attachments) =>
      withLive('editQueued', false)(runId, (handle) =>
        handle.editQueuedMessage(messageId, text, attachments)
      ),
    removeQueued: (runId, messageId) =>
      withLive('removeQueued', false)(runId, (handle) => handle.removeQueuedMessage(messageId)),
    sendQueuedNow: (runId, messageId) =>
      withLive('sendQueuedNow', false)(runId, (handle) => handle.sendQueuedMessageNow(messageId)),
    answer,
    requests: SubscriptionRef.changes(requestsRef).pipe(
      Stream.map((current) =>
        [...current].map(([runId, request]): RunRequest => ({ runId, request }))
      )
    ),
    interrupt: (runId) => withLive('interrupt', false)(runId, (handle) => handle.interrupt()),
    resumeParked: (runId) =>
      withLive('resumeParked', false)(runId, (handle) => handle.resumeParked),
    rewind: (runId, messageUuid, resumeAnchorUuid) =>
      withLive('rewind', true)(runId, (handle) =>
        handle.rewindToCheckpoint(messageUuid, resumeAnchorUuid)
      ),
    setThinkingLevel: (runId: string, level: ThinkingLevel) =>
      updateSpec(runId, { thinkingLevel: level }).pipe(
        Effect.andThen(withLive('setThinkingLevel', false)(runId, (h) => h.setThinkingLevel(level)))
      ),
    setPermissionMode: (runId: string, mode: PermissionMode) =>
      updateSpec(runId, { permissionMode: mode }).pipe(
        Effect.andThen(
          withLive('setPermissionMode', false)(runId, (h) => h.setPermissionMode(mode))
        )
      ),
    setModel: (runId: string, model: string) =>
      updateSpec(runId, { model }).pipe(
        Effect.andThen(withLive('setModel', false)(runId, (h) => h.setModel(model)))
      ),
    awaitIdle: (runId) =>
      Effect.flatMap(live(runId), (entry) => (entry === undefined ? Effect.void : entry.idle)),
    isLive: (runId) => Effect.map(live(runId), (entry) => entry !== undefined),
    close: (runId) => openLock.withPermits(1)(teardown(runId)),
    addLifecycleHook,
    markDirectoryCreated: (runId) =>
      rows
        .setDirectoryCreated(runId, true)
        .pipe(Effect.andThen(Effect.logInfo('Marked a run directory as created', { runId }))),
    end,
    holdRun,
    retire: (runId, as) =>
      openLock
        .withPermits(1)(teardown(runId))
        .pipe(
          Effect.andThen(as === 'archived' ? rows.setStatus(runId, 'archived') : deleteRow(runId)),
          Effect.andThen(Effect.logInfo('Retired a run', { runId, as }))
        ),
    runIds: rows.ids,
    list: Effect.gen(function* () {
      const entries = yield* Ref.get(entriesRef)
      const registered = new Set((yield* deps.adapters).map((adapter) => adapter.id))
      return (yield* rows.list).map((row) => ({
        runId: row.runId,
        cwd: cwdOf(row.spec),
        sourceDirectory: row.spec.sourceCwd,
        model: row.spec.model,
        backend: row.spec.backend,
        thinkingLevel: row.spec.thinkingLevel,
        permissionMode: row.spec.permissionMode,
        sessionId: row.sessionId,
        status: row.status === 'running' && !registered.has(row.spec.backend) ? 'idle' : row.status,
        live: entries.has(row.runId)
      }))
    }),
    openInTab,
    defaultSelection: deps.defaultSelection,
    busy: SubscriptionRef.changes(activityRef).pipe(
      Stream.map((current) =>
        [...current]
          .filter(([, activity]) => isBusy(activity))
          .map(([runId]) => runId)
          .sort()
      ),
      Stream.changesWith(sameIds)
    ),
    changes: Stream.fromPubSub(changes),
    discoverSessions: (directory) =>
      Effect.flatMap(deps.adapters, (adapters) =>
        Effect.forEach(
          adapters,
          (adapter) =>
            adapter.backend.discoverSessions === undefined
              ? Effect.logDebug('The agent adapter cannot discover sessions', {
                  adapter: adapter.id,
                  directory
                }).pipe(Effect.as([]))
              : adapter.backend
                  .discoverSessions(directory)
                  .pipe(
                    Effect.map((sessions) =>
                      sessions.map((session) => ({ ...session, backend: adapter.id }))
                    )
                  ),
          { concurrency: 'unbounded' }
        ).pipe(Effect.map((found) => found.flat()))
      )
  }

  const normaliseWaiting = Effect.gen(function* () {
    const entries = yield* Ref.get(entriesRef)
    const stored = (yield* rows.list).filter(
      (row) => !entries.has(row.runId) && row.status === 'waiting'
    )
    yield* Effect.forEach(stored, (row) => rows.setStatus(row.runId, 'idle'), { discard: true })
  })

  const recover = Effect.fn('RunRegistry.recover')(function* (adapter: string) {
    const entries = yield* Ref.get(entriesRef)
    const inProgress = (yield* rows.list).filter(
      (row) => !entries.has(row.runId) && row.status === 'running' && row.spec.backend === adapter
    )
    yield* Effect.logInfo('Recovering runs whose turn was in progress', {
      adapter,
      runs: inProgress.map((row) => row.runId)
    })
    yield* Effect.forEach(
      inProgress,
      (row) =>
        Option.isNone(row.sessionId)
          ? interruptedBeforeStart(row.runId)
          : ensureLive(row.runId).pipe(Effect.asVoid),
      { discard: true }
    )
  })

  const setUsageLimitResume = Effect.fn('RunRegistry.setUsageLimitResume')(function* (
    mode: Parking.UsageLimitResume
  ) {
    const entries = yield* Ref.get(entriesRef)
    yield* Effect.forEach(entries.values(), (entry) => entry.repark(mode), { discard: true })
  })

  return { runs, normaliseWaiting, recover, setUsageLimitResume }
})
