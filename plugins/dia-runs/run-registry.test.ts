import {
  type AgentBackend,
  type AgentSession,
  type SessionEnd,
  unavailableBackend
} from '@dia-plugin/dia-agent-adapters/backend'
import { type AgentAdapter, notLoadedMessage } from '@dia-plugin/dia-agent-adapters/registry'
import {
  Attention,
  BackgroundTasksChanged,
  type OutboundMessage,
  PermissionRequested,
  SessionId,
  SessionStarted,
  type SessionToolOptions,
  TurnCompleted,
  TurnUsageReported,
  UserMessagesSent
} from '@dia-plugin/dia-agent-adapters/session'
import { NO_SESSION_ADDITIONS, type SessionAdditions } from '@dia-plugin/dia-meta/contract'
import * as PaneEvents from '@dia-plugin/dia-run-events/events'
import type { RunEvents } from '@dia-plugin/dia-run-events/run-events'
import type { ToolScope } from '@dia-plugin/dia-tools/tool'
import {
  type WorktreeInfo,
  WorktreeReleased,
  type Worktrees
} from '@dia-plugin/dia-worktrees/worktrees'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Schedule,
  Schema,
  Scope,
  Stream
} from 'effect'
import { SqlClient } from 'effect/sql'
import { openDatabase } from '../../src/host/services/database'
import { runsMigrations } from './migrations'
import { makeRunRegistry } from './run-registry'
import { makeRunRows, type RunRows, StoredSpec } from './run-rows'
import {
  PermissionAnswer,
  type RunChange,
  RunDeleted,
  type RunLifecycleHook,
  type Runs,
  type TabPlacement
} from './runs'

const RUN = 'aaaaaaaa-0000-4000-8000-000000000001'
const STARTED = 'bbbbbbbb-0000-4000-8000-000000000002'
const SESSION = SessionId.make('session-1')

const JOB_TITLE_RULES = {
  allow: ['mcp__dia__org_read'],
  ask: ['Bash(git push)'],
  deny: ['Read(./.env)']
}
const DIA_TOOLS: SessionToolOptions = {
  permissions: { allow: ['mcp__dia__shared'], ask: [], deny: [] },
  mcpServers: { dia: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} } },
  skills: []
}

interface FakeSession {
  readonly backend: string
  readonly resume: Option.Option<SessionId>
  readonly systemPromptAppend: string
  readonly tools: Option.Option<SessionToolOptions>
  readonly calls: Array<string>
  readonly emit: (message: OutboundMessage) => Effect.Effect<void>
}

const makeWorld = (
  rows: RunRows,
  additions: SessionAdditions = NO_SESSION_ADDITIONS,
  diaTools: Option.Option<SessionToolOptions> = Option.none(),
  registered: ReadonlyArray<string> = ['dia-claude-code'],
  gitOps: Option.Option<Worktrees> = Option.none(),
  existingPaths: ReadonlySet<string> = new Set()
) => {
  const sessions: Array<FakeSession> = []
  const appended: Array<PaneEvents.PaneEvent> = []
  const logOrder: Array<string> = []
  const toolScopes: Array<ToolScope> = []
  const backend: AgentBackend = {
    ...unavailableBackend('fake'),
    openSession: ({ config, resume, emit, systemPromptAppend, tools }) =>
      Effect.gen(function* () {
        const ended = yield* Deferred.make<SessionEnd>()
        const calls: Array<string> = []
        sessions.push({ backend: config.backend, resume, systemPromptAppend, tools, calls, emit })
        const record =
          (name: string) =>
          (...args: ReadonlyArray<unknown>) =>
            Effect.sync(() => void calls.push([name, ...args.map(String)].join(':')))
        const session: AgentSession = {
          sendText: (text, mode) => record('sendText')(text, mode),
          editQueuedText: record('editQueuedText'),
          removeQueuedText: record('removeQueuedText'),
          sendQueuedNow: record('sendQueuedNow'),
          messageQueue: Effect.succeed({ queued: [], held: false, paused: false }),
          setThinkingLevel: record('setThinkingLevel'),
          setPermissionMode: record('setPermissionMode'),
          setModel: record('setModel'),
          resolvePermission: record('resolvePermission'),
          resolveQuestion: record('resolveQuestion'),
          resolvePlanReview: record('resolvePlanReview'),
          interrupt: () => record('interrupt')(),
          rewindToCheckpoint: record('rewindToCheckpoint'),
          resume: record('resume')(),
          holdTurns: Effect.acquireRelease(record('holdTurns')(), () => record('releaseTurns')()),
          ended: Deferred.await(ended)
        }
        return session
      })
  }
  const runEvents = {
    append: (_runId: string, entries: ReadonlyArray<{ readonly event: PaneEvents.PaneEvent }>) =>
      Effect.sync(() => {
        appended.push(...entries.map((entry) => entry.event))
        logOrder.push(...entries.map((entry) => entry.event._tag))
        return entries.map(() => Option.some(1))
      }),
    seed: () => Effect.void,
    record: () =>
      Effect.succeed((message: OutboundMessage) =>
        Effect.sync(() => void logOrder.push(message._tag))
      )
  } as unknown as RunEvents
  const adapters: Array<AgentAdapter> = registered.map((id) => ({
    id,
    label: id,
    backend,
    textGeneration: Option.none()
  }))
  const registry = makeRunRegistry({
    rows,
    backendOf: (id) =>
      Effect.sync(
        () =>
          adapters.find((adapter) => adapter.id === id)?.backend ??
          unavailableBackend(notLoadedMessage(id))
      ),
    adapters: Effect.sync(() => [...adapters]),
    runEvents: Effect.succeed(Option.some(runEvents)),
    gitOps: Effect.succeed(gitOps),
    pathExists: (path) => Effect.sync(() => existingPaths.has(path)),
    additions: Effect.succeed(additions),
    promptLines: () => Effect.succeed([]),
    workspacePrompt: (directory) => Effect.succeed(`Workspace ${directory}.`),
    sessionTools: (scope) =>
      Effect.sync(() => {
        toolScopes.push(scope)
        return diaTools
      }),
    usageLimitResume: Effect.succeed('automatic'),
    newRunId: Effect.succeed(STARTED),
    defaultSelection: Effect.succeed(Option.none())
  })
  return { sessions, appended, logOrder, toolScopes, registry, adapters, backend }
}

const eventually = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.flatMap((value) => (done(value) ? Effect.succeed(value) : Effect.fail(value))),
    Effect.retry({ times: 200, schedule: Schedule.spaced(Duration.millis(5)) }),
    Effect.catch((value) => Effect.succeed(value))
  )

const withRows = <A, E>(
  body: (rows: RunRows, sql: SqlClient.SqlClient) => Effect.Effect<A, E, Scope.Scope>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-runs-' })
    const sql = yield* openDatabase(`${dir}/data.db`, runsMigrations)
    const rows = yield* makeRunRows.pipe(Effect.provideService(SqlClient.SqlClient, sql))
    return yield* body(rows, sql)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const tabSpec = {
  runId: RUN,
  sourceCwd: '/repo',
  model: 'm',
  backend: 'dia-claude-code',
  thinkingLevel: 'adaptive' as const,
  permissionMode: 'default' as const,
  worktree: undefined,
  resume: Option.none<SessionId>()
}

const startOptions = {
  cwd: '/repo',
  model: 'm',
  backend: 'dia-claude-code',
  thinkingLevel: 'adaptive' as const,
  permissionMode: 'default' as const,
  text: 'tidy the README'
}

const statusOf = (rows: RunRows, runId: string) =>
  Effect.map(
    rows.get(runId),
    Option.map((row) => row.status)
  )

describe('run registry', () => {
  it.live('sends a message to a tab run and records the run as having a tab', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        yield* runs.open(tabSpec)
        yield* runs.send(RUN, 'hello', 'queue')

        assert.deepStrictEqual(world.sessions[0]?.calls, ['sendText:hello:queue'])
        assert.isTrue(Option.getOrThrow(yield* rows.get(RUN)).hasTab)
      })
    )
  )

  it.live('starts a run with no tab, sends it the text, and records it without a tab', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        const runId = yield* runs.start(startOptions)

        assert.strictEqual(runId, STARTED)
        assert.deepStrictEqual(world.sessions[0]?.calls, ['sendText:tidy the README:queue'])
        assert.isFalse(Option.getOrThrow(yield* rows.get(STARTED)).hasTab)
      })
    )
  )

  it.live('starts a run that waits for its first message when given no text', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        const { text: _text, ...withoutText } = startOptions

        yield* runs.start(withoutText)

        assert.deepStrictEqual(
          [world.sessions[0]?.calls, yield* runs.busy.pipe(Stream.runHead)],
          [[], Option.some([])]
        )
      })
    )
  )

  it.live('stores the backend a run starts with in its row', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry

        yield* runs.start({ ...startOptions, backend: 'other' })

        assert.strictEqual(Option.getOrThrow(yield* rows.get(STARTED)).spec.backend, 'other')
      })
    )
  )

  it.live('stores dia-claude-code in the row of a run started on it', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry

        yield* runs.start(startOptions)

        assert.strictEqual(
          Option.getOrThrow(yield* rows.get(STARTED)).spec.backend,
          'dia-claude-code'
        )
      })
    )
  )

  it.live('keeps the stored backend when a run opens with a request naming another', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open({ ...tabSpec, backend: 'first' })
        yield* runs.close(RUN)

        const config = yield* runs.open({ ...tabSpec, backend: 'second' })

        assert.deepStrictEqual(
          [config.backend, Option.getOrThrow(yield* rows.get(RUN)).spec.backend],
          ['first', 'first']
        )
      })
    )
  )

  it.live('reports the backend of every run in the list', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.start({ ...startOptions, backend: 'other' })

        const listed = yield* runs.list

        assert.deepStrictEqual(
          listed.map((info) => info.backend),
          ['other']
        )
      })
    )
  )

  it.live('carries the backend of a run in its request for a tab', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.start({ ...startOptions, backend: 'other' })
        const requested = yield* runs.changes.pipe(
          Stream.filter((change: RunChange) => change._tag === 'RunTabRequested'),
          Stream.runHead,
          Effect.forkScoped({ startImmediately: true })
        )

        yield* runs.openInTab(STARTED)

        const change = Option.getOrThrow(yield* Fiber.join(requested))
        assert.strictEqual(change._tag === 'RunTabRequested' ? change.backend : undefined, 'other')
      })
    )
  )

  const firstDeletion = (runs: Runs) =>
    runs.changes.pipe(
      Stream.filter(Schema.is(RunDeleted)),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true })
    )

  it.live('publishes the deleted run and its source directory when a run is deleted', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.start(startOptions)
        const deleted = yield* firstDeletion(runs)

        yield* runs.retire(STARTED, 'deleted')

        assert.deepStrictEqual(
          Option.getOrThrow(yield* Fiber.join(deleted)),
          RunDeleted.make({ runId: STARTED, sourceDirectory: startOptions.cwd })
        )
      })
    )
  )

  it.live('publishes no deletion for an archived run or a run with no row', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.start(startOptions)
        const deleted = yield* firstDeletion(runs)

        yield* runs.retire(RUN, 'archived')
        yield* runs.retire('cccccccc-0000-4000-8000-000000000003', 'deleted')
        yield* runs.retire(STARTED, 'deleted')

        const first = Option.getOrThrow(yield* Fiber.join(deleted))
        assert.strictEqual(first.runId, STARTED)
      })
    )
  )

  const recordingGitOps = (created: WorktreeInfo, released: Array<string>): Worktrees => ({
    createWorktree: () => Effect.succeed(created),
    reattachWorktree: (info) => Effect.succeed(info),
    releaseWorktree: (info) =>
      Effect.sync(() => {
        released.push(info.path)
        return WorktreeReleased.make({})
      }),
    findIncludedFiles: () => Effect.succeed(Option.none()),
    copyIncludedFiles: () => Effect.succeed([])
  })

  it.live("keeps a worktree run's worktree when the run closes or is retired", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const released: Array<string> = []
        const created = { path: '/trees/calm-otter', branch: 'dia/calm-otter', sourceRepo: '/repo' }
        const world = makeWorld(
          rows,
          NO_SESSION_ADDITIONS,
          Option.none(),
          ['dia-claude-code'],
          Option.some(recordingGitOps(created, released))
        )
        const { runs } = yield* world.registry
        yield* runs.open({ ...tabSpec, worktree: { _tag: 'Create', label: 'Tab: repo' } })

        yield* runs.close(RUN)
        yield* runs.retire(RUN, 'archived')

        assert.deepStrictEqual(released, [])
      })
    )
  )

  it.live('keeps the worktrees of open runs when the registry closes at quit', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const released: Array<string> = []
        const created = { path: '/trees/calm-otter', branch: 'dia/calm-otter', sourceRepo: '/repo' }
        const world = makeWorld(
          rows,
          NO_SESSION_ADDITIONS,
          Option.none(),
          ['dia-claude-code'],
          Option.some(recordingGitOps(created, released))
        )
        const scope = yield* Scope.make()
        const { runs } = yield* world.registry.pipe(Scope.provide(scope))
        yield* runs.open({ ...tabSpec, worktree: { _tag: 'Create', label: 'Tab: repo' } })

        yield* Scope.close(scope, Exit.void)

        assert.deepStrictEqual(released, [])
      })
    )
  )

  it.live("lists a worktree run's source directory beside its worktree directory", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        yield* rows.upsert(
          RUN,
          {
            sourceCwd: '/repo',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default',
            worktree: { path: '/trees/calm-otter', branch: 'dia/calm-otter', sourceRepo: '/repo' }
          },
          Option.none(),
          false
        )
        const { runs } = yield* makeWorld(rows).registry

        const [info] = yield* runs.list

        assert.deepStrictEqual([info?.cwd, info?.sourceDirectory], ['/trees/calm-otter', '/repo'])
      })
    )
  )

  const storeUnreadableRow = (rows: RunRows, sql: SqlClient.SqlClient) =>
    Effect.andThen(
      rows.upsert(
        RUN,
        Schema.decodeUnknownSync(StoredSpec)({
          sourceCwd: '/repo',
          model: 'm',
          thinkingLevel: 'adaptive',
          permissionMode: 'default',
          worktree: null
        }),
        Option.none(),
        true
      ),
      sql`UPDATE runs SET spec_json = '{"unreadable":true}' WHERE run_id = ${RUN}`
    )

  it.live('lists the id of a run whose stored spec cannot be read', () =>
    withRows((rows, sql) =>
      Effect.gen(function* () {
        yield* storeUnreadableRow(rows, sql)
        const { runs } = yield* makeWorld(rows).registry

        const ids = yield* runs.runIds

        assert.deepStrictEqual([(yield* runs.list).length, ids], [0, Option.some([RUN])])
      })
    )
  )

  it.live('deletes the row of a run whose stored spec cannot be read', () =>
    withRows((rows, sql) =>
      Effect.gen(function* () {
        yield* storeUnreadableRow(rows, sql)
        const { runs } = yield* makeWorld(rows).registry

        yield* runs.retire(RUN, 'deleted')

        assert.deepStrictEqual(yield* runs.runIds, Option.some([]))
      })
    )
  )

  it('decodes a stored spec without a backend as dia-claude-code', () => {
    const decoded = Schema.decodeUnknownSync(StoredSpec)({
      sourceCwd: '/repo',
      model: 'm',
      thinkingLevel: 'adaptive',
      permissionMode: 'default',
      worktree: null
    })

    assert.strictEqual(decoded.backend, 'dia-claude-code')
  })

  it.live("describes a run's worktree, not its project directory, in the system prompt", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const created = { path: '/trees/calm-otter', branch: 'dia/calm-otter', sourceRepo: '/repo' }
        const world = makeWorld(
          rows,
          NO_SESSION_ADDITIONS,
          Option.none(),
          ['dia-claude-code'],
          Option.some(recordingGitOps(created, []))
        )
        const { runs } = yield* world.registry

        yield* runs.open({ ...tabSpec, worktree: { _tag: 'Create', label: 'Tab: repo' } })

        assert.strictEqual(world.sessions[0]?.systemPromptAppend, 'Workspace /trees/calm-otter.')
      })
    )
  )

  it.live("appends a started run's own text to dia's system prompt additions", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows, { systemPromptAppend: 'Use dia tools.', pluginPaths: [] })
        const { runs } = yield* world.registry

        yield* runs.start({ ...startOptions, systemPromptAppend: 'You are a software engineer.' })

        assert.strictEqual(
          world.sessions[0]?.systemPromptAppend,
          `Use dia tools.\n\nYou are a software engineer.\n\nWorkspace /repo.`
        )
      })
    )
  )

  it.live("keeps a started run's system prompt text when it opens again after a restart", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const before = makeWorld(rows)
        const firstStart = yield* Scope.make()
        const { runs } = yield* before.registry.pipe(Effect.provideService(Scope.Scope, firstStart))
        yield* runs.start({ ...startOptions, systemPromptAppend: 'You are a software engineer.' })
        yield* Scope.close(firstStart, Exit.void)

        const after = makeWorld(rows)
        const reopened = yield* after.registry
        yield* reopened.runs.open({ ...tabSpec, runId: STARTED })

        assert.strictEqual(
          after.sessions[0]?.systemPromptAppend,
          `You are a software engineer.\n\nWorkspace /repo.`
        )
      })
    )
  )

  it.live("adds a started run's permission rules to the dia server's session tools", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows, NO_SESSION_ADDITIONS, Option.some(DIA_TOOLS))
        const { runs } = yield* world.registry

        yield* runs.start({ ...startOptions, permissions: JOB_TITLE_RULES })

        assert.deepStrictEqual(
          world.sessions[0]?.tools,
          Option.some({
            ...DIA_TOOLS,
            permissions: {
              allow: ['mcp__dia__shared', 'mcp__dia__org_read'],
              ask: ['Bash(git push)'],
              deny: ['Read(./.env)']
            }
          })
        )
      })
    )
  )

  it.live("gives a started run its permission rules when dia's tools registry is absent", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        yield* runs.start({ ...startOptions, permissions: JOB_TITLE_RULES })

        assert.deepStrictEqual(
          world.sessions[0]?.tools,
          Option.some({ permissions: JOB_TITLE_RULES, mcpServers: {}, skills: [] })
        )
      })
    )
  )

  it.live('leaves the session tools as dia gives them for a run started without rules', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows, NO_SESSION_ADDITIONS, Option.some(DIA_TOOLS))
        const { runs } = yield* world.registry

        yield* runs.start(startOptions)

        assert.deepStrictEqual(world.sessions[0]?.tools, Option.some(DIA_TOOLS))
      })
    )
  )

  it.live("keeps a started run's permission rules when it opens again after a restart", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const before = makeWorld(rows)
        const firstStart = yield* Scope.make()
        const { runs } = yield* before.registry.pipe(Effect.provideService(Scope.Scope, firstStart))
        yield* runs.start({ ...startOptions, permissions: JOB_TITLE_RULES })
        yield* Scope.close(firstStart, Exit.void)

        const after = makeWorld(rows)
        const reopened = yield* after.registry
        yield* reopened.runs.open({ ...tabSpec, runId: STARTED })

        assert.deepStrictEqual(
          after.sessions[0]?.tools,
          Option.some({ permissions: JOB_TITLE_RULES, mcpServers: {}, skills: [] })
        )
      })
    )
  )

  it.live("opens a started run's session with its labels and context after a restart", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const before = makeWorld(rows)
        const firstStart = yield* Scope.make()
        const { runs } = yield* before.registry.pipe(Effect.provideService(Scope.Scope, firstStart))
        yield* runs.start({ ...startOptions, labels: ['issue'], context: { issueId: 'i-1' } })
        yield* Scope.close(firstStart, Exit.void)

        const after = makeWorld(rows)
        const reopened = yield* after.registry
        yield* reopened.runs.send(STARTED, 'continue', 'queue')

        const expected: ToolScope = {
          runId: STARTED,
          project: '/repo',
          labels: ['issue'],
          context: { issueId: 'i-1' }
        }
        assert.deepStrictEqual(after.toolScopes, [expected])
      })
    )
  )

  it.live("keeps a started run's labels and context when its tab opens it after a restart", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const before = makeWorld(rows)
        const firstStart = yield* Scope.make()
        const { runs } = yield* before.registry.pipe(Effect.provideService(Scope.Scope, firstStart))
        yield* runs.start({ ...startOptions, labels: ['issue'], context: { issueId: 'i-1' } })
        yield* Scope.close(firstStart, Exit.void)

        const after = makeWorld(rows)
        const reopened = yield* after.registry
        yield* reopened.runs.open({ ...tabSpec, runId: STARTED })

        const expected: ToolScope = {
          runId: STARTED,
          project: '/repo',
          labels: ['issue'],
          context: { issueId: 'i-1' }
        }
        assert.deepStrictEqual(after.toolScopes, [expected])
      })
    )
  )

  it.live('resumes the turn in progress of a run with no tab after a restart', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const before = makeWorld(rows)
        const firstStart = yield* Scope.make()
        const { runs } = yield* before.registry.pipe(Effect.provideService(Scope.Scope, firstStart))
        yield* runs.start(startOptions)
        const session = before.sessions[0]
        if (session === undefined) return assert.fail('no session opened')
        yield* session.emit(SessionStarted.make({ sessionId: SESSION }))
        yield* session.emit(UserMessagesSent.make({ messages: [] }))
        yield* eventually(statusOf(rows, STARTED), (status) => Option.contains(status, 'running'))
        yield* Scope.close(firstStart, Exit.void)

        const after = makeWorld(rows)
        const { recover } = yield* after.registry
        yield* recover('dia-claude-code')

        assert.deepStrictEqual(
          after.sessions.map((resumed) => [resumed.resume, resumed.calls]),
          [[Option.some(SESSION), ['resume']]]
        )
      })
    )
  )

  it.live('does not open an idle run on recovery', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        yield* rows.upsert(
          RUN,
          {
            sourceCwd: '/repo',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default',
            worktree: null
          },
          Option.some(SESSION),
          true
        )
        const world = makeWorld(rows)
        const { recover } = yield* world.registry

        yield* recover('dia-claude-code')

        assert.deepStrictEqual(world.sessions, [])
      })
    )
  )

  it.live(
    'sets a run that waited for an answer at shutdown idle at startup, without opening it',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          yield* rows.upsert(
            RUN,
            {
              sourceCwd: '/repo',
              model: 'm',
              backend: 'dia-claude-code',
              thinkingLevel: 'adaptive',
              permissionMode: 'default',
              worktree: null
            },
            Option.some(SESSION),
            true
          )
          yield* rows.setStatus(RUN, 'waiting')
          const world = makeWorld(rows)
          const { normaliseWaiting } = yield* world.registry

          yield* normaliseWaiting

          assert.deepStrictEqual(
            [yield* statusOf(rows, RUN), world.sessions.length],
            [Option.some('idle'), 0]
          )
        })
      )
  )

  it.live('marks a run cut off before its session started idle and tells the user to resend', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        yield* rows.upsert(
          RUN,
          {
            sourceCwd: '/repo',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default',
            worktree: null
          },
          Option.none(),
          true
        )
        yield* rows.setStatus(RUN, 'running')
        const world = makeWorld(rows)
        const { recover } = yield* world.registry

        yield* recover('dia-claude-code')

        assert.deepStrictEqual(yield* statusOf(rows, RUN), Option.some('idle'))
        assert.deepStrictEqual(world.sessions, [])
        assert.deepStrictEqual(
          world.appended.flatMap((event) =>
            event._tag === 'PaneAttentionChanged' && event.attention._tag === 'Errored'
              ? [event.attention.error.message]
              : []
          ),
          ['The turn was interrupted before it started. Send your message again.']
        )
      })
    )
  )

  const clearedTasks = PaneEvents.PaneBackgroundTasksChanged.make({ paneId: RUN, tasks: [] })

  const storeRun = (rows: RunRows, worktree: WorktreeInfo | null) =>
    rows.upsert(
      RUN,
      {
        sourceCwd: '/repo',
        model: 'm',
        backend: 'dia-claude-code',
        thinkingLevel: 'adaptive',
        permissionMode: 'default',
        worktree
      },
      Option.some(SESSION),
      true
    )

  it.live('clears the background tasks of an earlier process when a stored run opens', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        yield* storeRun(rows, null)
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        yield* runs.open(tabSpec)
        yield* runs.open(tabSpec)

        assert.deepStrictEqual(world.appended, [clearedTasks])
      })
    )
  )

  it.live('clears no background tasks for a run that has never run', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(world.appended, [])
      })
    )
  )

  it.live('clears the background tasks of a stored run whose worktree cannot be reattached', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const worktree = {
          path: '/trees/calm-otter',
          branch: 'dia/calm-otter',
          sourceRepo: '/repo'
        }
        yield* storeRun(rows, worktree)
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        const refused = yield* runs
          .open({ ...tabSpec, worktree: { _tag: 'Reattach', info: worktree } })
          .pipe(Effect.flip)

        assert.strictEqual(refused._tag, 'WorktreeReattachError')
        assert.deepStrictEqual(world.appended, [clearedTasks])
      })
    )
  )

  it.live('leaves a run started before recovery to its own session', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs, recover } = yield* world.registry
        yield* runs.start(startOptions)
        const session = world.sessions[0]
        if (session === undefined) return assert.fail('no session opened')
        yield* session.emit(UserMessagesSent.make({ messages: [] }))
        yield* eventually(statusOf(rows, STARTED), (status) => Option.contains(status, 'running'))

        yield* recover('dia-claude-code')

        assert.deepStrictEqual(
          [yield* statusOf(rows, STARTED), world.sessions.length, world.appended.length],
          [Option.some('running'), 1, 0]
        )
      })
    )
  )

  it.live('asks for a tab for a run with no tab and records that it has one', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const requested = yield* runs.changes.pipe(
          Stream.filter((change: RunChange) => change._tag === 'RunTabRequested'),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkScoped({ startImmediately: true })
        )

        yield* runs.openInTab(STARTED)

        assert.deepStrictEqual(
          (yield* Fiber.join(requested)).map((change) => [change.runId, change._tag]),
          [[STARTED, 'RunTabRequested']]
        )
        assert.isTrue(Option.getOrThrow(yield* rows.get(STARTED)).hasTab)
      })
    )
  )

  it.live("puts a worktree run's tab in its worktree and passes the worktree on", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const worktree = {
          path: '/trees/brave-otter',
          branch: 'dia/brave-otter',
          sourceRepo: '/repo'
        }
        yield* rows.upsert(
          RUN,
          {
            sourceCwd: '/repo',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default',
            worktree
          },
          Option.none(),
          false
        )
        const { runs } = yield* makeWorld(rows).registry
        const requested = yield* runs.changes.pipe(
          Stream.filter((change: RunChange) => change._tag === 'RunTabRequested'),
          Stream.runHead,
          Effect.forkScoped({ startImmediately: true })
        )

        yield* runs.openInTab(RUN, { projectDirectory: '/repo', select: false })

        const change = Option.getOrThrow(yield* Fiber.join(requested))
        assert.deepStrictEqual(
          change._tag === 'RunTabRequested'
            ? [change.directory, change.worktree, change.projectDirectory]
            : change._tag,
          [worktree.path, worktree, '/repo']
        )
      })
    )
  )

  const requestedPlacement = (placement?: TabPlacement) =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.start(startOptions)
        const requested = yield* runs.changes.pipe(
          Stream.filter((change: RunChange) => change._tag === 'RunTabRequested'),
          Stream.runHead,
          Effect.forkScoped({ startImmediately: true })
        )
        yield* runs.openInTab(STARTED, placement)
        const change = Option.getOrThrow(yield* Fiber.join(requested))
        return change._tag === 'RunTabRequested'
          ? [change.directory, change.projectDirectory, change.select]
          : change._tag
      })
    )

  it.live("files a run's tab under the run's directory and selects it without a placement", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* requestedPlacement(), [
        startOptions.cwd,
        startOptions.cwd,
        true
      ])
    })
  )

  it.live("files a run's tab under the placement's project and keeps its working directory", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* requestedPlacement({ projectDirectory: 'C:/dia', select: false }),
        [startOptions.cwd, 'C:/dia', false]
      )
    })
  )

  it.live('lists the permission request of a run with no tab until it is answered', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')
        yield* session.emit(SessionStarted.make({ sessionId: SESSION }))
        yield* session.emit(UserMessagesSent.make({ messages: [] }))

        yield* session.emit(
          PermissionRequested.make({ requestId: 'p1', toolName: 'Bash', input: {} })
        )
        const listed = yield* eventually(Stream.runHead(runs.requests), (current) =>
          Option.exists(current, (requests) => requests.length === 1)
        )

        assert.deepStrictEqual(
          Option.map(listed, (requests) =>
            requests.map(({ runId, request }) => [runId, request.requestId])
          ),
          Option.some([[STARTED, 'p1']])
        )
      })
    )
  )

  it.live('passes an answer to the session, resumes the run and drops the request', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')
        yield* session.emit(SessionStarted.make({ sessionId: SESSION }))
        yield* session.emit(UserMessagesSent.make({ messages: [] }))
        yield* session.emit(
          PermissionRequested.make({ requestId: 'p1', toolName: 'Bash', input: {} })
        )
        yield* eventually(statusOf(rows, STARTED), (status) => Option.contains(status, 'waiting'))

        yield* runs.answer(
          STARTED,
          'p1',
          PermissionAnswer.make({ response: Attention.Allow.make({}) })
        )

        const remaining = yield* eventually(Stream.runHead(runs.requests), (current) =>
          Option.exists(current, (requests) => requests.length === 0)
        )
        assert.deepStrictEqual(
          [
            session.calls.filter((call) => call.startsWith('resolvePermission:p1:')).length,
            yield* statusOf(rows, STARTED),
            Option.map(remaining, (requests) => requests.length)
          ],
          [1, Option.some('running'), Option.some(0)]
        )
      })
    )
  )
})

const busyNow = (runs: { readonly busy: Stream.Stream<ReadonlyArray<string>> }) =>
  Effect.map(
    Stream.runHead(runs.busy),
    Option.getOrElse(() => [])
  )

describe('run adapters', () => {
  const runningRow = (rows: RunRows, backend: string) =>
    Effect.gen(function* () {
      yield* rows.upsert(
        RUN,
        {
          sourceCwd: '/repo',
          model: 'm',
          backend,
          thinkingLevel: 'adaptive',
          permissionMode: 'default',
          worktree: null
        },
        Option.some(SESSION),
        true
      )
      yield* rows.setStatus(RUN, 'running')
    })

  it.live(
    'ends a run opened while its adapter is not registered, saying so and keeping its adapter',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          const world = makeWorld(rows, NO_SESSION_ADDITIONS, Option.none(), [])
          const { runs } = yield* world.registry

          yield* runs.open(tabSpec)
          const errors = yield* eventually(
            Effect.sync(() =>
              world.appended.flatMap((event) =>
                event._tag === 'PaneAttentionChanged' && event.attention._tag === 'Crashed'
                  ? [event.attention.error.message]
                  : []
              )
            ),
            (messages) => messages.length > 0
          )

          assert.deepStrictEqual(errors, [
            'Pane session ended unexpectedly: dia-claude-code is not loaded'
          ])
          assert.strictEqual(
            Option.getOrThrow(yield* rows.get(RUN)).spec.backend,
            'dia-claude-code'
          )
        })
      )
  )

  it.live(
    'lists a running run as idle while its adapter is not registered, leaving the stored row running',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          yield* runningRow(rows, 'adapter-b')
          const { runs } = yield* makeWorld(rows, NO_SESSION_ADDITIONS, Option.none(), [
            'adapter-a'
          ]).registry

          const listed = yield* runs.list

          assert.deepStrictEqual(
            [listed[0]?.status, yield* statusOf(rows, RUN)],
            ['idle', Option.some('running')]
          )
        })
      )
  )

  it.live(
    'resumes a running run of adapter B when B registers after A, and leaves it alone until then',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          yield* runningRow(rows, 'adapter-b')
          const world = makeWorld(rows, NO_SESSION_ADDITIONS, Option.none(), ['adapter-a'])
          const { recover } = yield* world.registry

          yield* recover('adapter-a')
          const whileUnregistered = [world.sessions.length, yield* statusOf(rows, RUN)]
          world.adapters.push({
            id: 'adapter-b',
            label: 'B',
            backend: world.backend,
            textGeneration: Option.none()
          })
          yield* recover('adapter-b')

          assert.deepStrictEqual(
            [whileUnregistered, world.sessions.map((opened) => [opened.backend, opened.resume])],
            [[0, Option.some('running')], [['adapter-b', Option.some(SESSION)]]]
          )
        })
      )
  )

  it.live('tags each discovered session with the adapter that found it', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows, NO_SESSION_ADDITIONS, Option.none(), [])
        const found =
          (sessionId: string): AgentBackend['discoverSessions'] =>
          () =>
            Effect.succeed([
              { sessionId: SessionId.make(sessionId), title: sessionId, startedAt: 1, model: 'm' }
            ])
        world.adapters.push(
          {
            id: 'adapter-a',
            label: 'A',
            textGeneration: Option.none(),
            backend: { ...world.backend, discoverSessions: found('s-a') }
          },
          {
            id: 'adapter-b',
            label: 'B',
            textGeneration: Option.none(),
            backend: { ...world.backend, discoverSessions: found('s-b') }
          },
          {
            id: 'adapter-c',
            label: 'C',
            backend: world.backend,
            textGeneration: Option.none()
          }
        )
        const { runs } = yield* world.registry

        const sessions = yield* runs.discoverSessions('/repo')

        assert.deepStrictEqual(
          sessions.map((session) => [session.sessionId, session.backend]),
          [
            ['s-a', 'adapter-a'],
            ['s-b', 'adapter-b']
          ]
        )
      })
    )
  )
})

describe('busy runs', () => {
  it.live('counts a started run as busy before its session reports the turn', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry

        yield* runs.start(startOptions)

        assert.deepStrictEqual(yield* busyNow(runs), [STARTED])
      })
    )
  )

  it.live('does not count a run waiting for the user', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')
        yield* session.emit(UserMessagesSent.make({ messages: [] }))

        yield* session.emit(
          PermissionRequested.make({ requestId: 'p1', toolName: 'Bash', input: {} })
        )

        assert.deepStrictEqual(yield* eventually(busyNow(runs), (busy) => busy.length === 0), [])
      })
    )
  )

  it.live('counts a run whose turn ended while a background task runs, until it ends', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')
        yield* session.emit(UserMessagesSent.make({ messages: [] }))
        yield* session.emit(
          BackgroundTasksChanged.make({
            tasks: [{ taskId: 't1', description: 'build', kind: 'command' }]
          })
        )

        yield* session.emit(TurnCompleted.make({}))
        const whileTaskRuns = yield* busyNow(runs)
        yield* session.emit(BackgroundTasksChanged.make({ tasks: [] }))
        const afterTaskEnds = yield* eventually(busyNow(runs), (busy) => busy.length === 0)

        assert.deepStrictEqual([whileTaskRuns, afterTaskEnds], [[STARTED], []])
      })
    )
  )
})

describe('run event order', () => {
  it.live("records a turn's end before the attention signal that ends the turn", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')

        yield* session.emit(TurnCompleted.make({}))
        const order = yield* eventually(
          Effect.sync(() => [...world.logOrder]),
          (logged) => logged.includes('PaneAttentionChanged')
        )

        assert.deepStrictEqual(
          order.filter((tag) => tag === 'TurnCompleted' || tag === 'PaneAttentionChanged'),
          ['TurnCompleted', 'PaneAttentionChanged']
        )
      })
    )
  )
  it.live("stores a turn's usage as a signal of its run", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.start(startOptions)
        const [session] = world.sessions
        if (session === undefined) return assert.fail('the run opened no session')
        const usage = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }

        yield* session.emit(TurnUsageReported.make({ usage }))
        const stored = yield* eventually(
          Effect.sync(() =>
            world.appended.filter((event) => event._tag === 'PaneTurnUsageReported')
          ),
          (events) => events.length > 0
        )

        assert.deepStrictEqual(stored, [{ _tag: 'PaneTurnUsageReported', paneId: STARTED, usage }])
      })
    )
  )
})

describe('run rows', () => {
  it.live('claims a call id once, so a resent call applies nothing', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const first = yield* rows.claim('call-1', RUN, 'SendMessage')
        const resent = yield* rows.claim('call-1', RUN, 'SendMessage')

        assert.deepStrictEqual([first, resent], [true, false])
      })
    )
  )
})

const recordingHook = (name: string, seen: Array<string>): RunLifecycleHook => ({
  opened: () => Effect.void,
  directoryCreated: (directory) =>
    Effect.sync(
      () =>
        void seen.push(
          `${name}:created:${directory.directory}:${Option.isSome(directory.worktree)}`
        )
    ),
  ending: (directory) => Effect.sync(() => void seen.push(`${name}:ending:${directory.directory}`))
})

const openedHook = (seen: Array<string>): RunLifecycleHook => ({
  opened: (directory) =>
    Effect.sync(() => void seen.push(`opened:${directory.runId}`)).pipe(
      Effect.andThen(
        Effect.addFinalizer(() => Effect.sync(() => void seen.push(`closed:${directory.runId}`)))
      )
    ),
  directoryCreated: (directory) => Effect.sync(() => void seen.push(`created:${directory.runId}`)),
  ending: () => Effect.void
})

const worktreeWorld = (rows: RunRows, existingPaths: ReadonlySet<string> = new Set()) =>
  makeWorld(
    rows,
    NO_SESSION_ADDITIONS,
    Option.none(),
    ['dia-claude-code'],
    Option.some({
      createWorktree: () => Effect.succeed(CALM_OTTER),
      reattachWorktree: (info) => Effect.succeed(info),
      releaseWorktree: () => Effect.succeed(WorktreeReleased.make({})),
      findIncludedFiles: () => Effect.succeed(Option.none()),
      copyIncludedFiles: () => Effect.succeed([])
    }),
    existingPaths
  )

const CALM_OTTER = { path: '/trees/calm-otter', branch: 'dia/calm-otter', sourceRepo: '/repo' }

const attentionsOf = (appended: ReadonlyArray<PaneEvents.PaneEvent>) =>
  appended.flatMap((event) =>
    event._tag === 'PaneAttentionChanged'
      ? [
          event.attention._tag === 'Errored'
            ? `Errored:${event.attention.error.message}`
            : event.attention._tag
        ]
      : []
  )

describe('run lifecycle hooks', () => {
  it.live('calls opened before directoryCreated when a tab opens a new run', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(openedHook(seen))

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, [`opened:${RUN}`, `created:${RUN}`])
      })
    )
  )

  it.live("runs a finalizer opened added when the run closes, so its scope is the run's", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(openedHook(seen))
        yield* runs.open(tabSpec)

        yield* runs.close(RUN)

        assert.strictEqual(seen.at(-1), `closed:${RUN}`)
      })
    )
  )

  it.live('calls opened, and not directoryCreated, when a tab reopens a closed run', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(openedHook(seen))
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)
        seen.length = 0

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, [`opened:${RUN}`])
      })
    )
  )

  it.live('calls opened when a message reopens a closed run that has a tab', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(openedHook(seen))
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)
        seen.length = 0

        yield* runs.send(RUN, 'hello', 'queue')

        assert.deepStrictEqual(seen, [`opened:${RUN}`])
      })
    )
  )

  it.live("calls a new hook's opened for each run a tab opened that is still live", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.start(startOptions)

        yield* runs.addLifecycleHook(openedHook(seen))

        assert.deepStrictEqual(seen, [`opened:${RUN}`])
      })
    )
  )

  it.live("calls directoryCreated with the run's directory when a tab opens a new run", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, ['scripts:created:/repo:false'])
      })
    )
  )

  it.live("calls directoryCreated with the new worktree's path for a Create request", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* worktreeWorld(rows).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.open({ ...tabSpec, worktree: { _tag: 'Create', label: 'Tab: repo' } })

        assert.deepStrictEqual(seen, ['scripts:created:/trees/calm-otter:true'])
      })
    )
  )

  it.live('does not call directoryCreated when a run with a row opens again', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, [])
      })
    )
  )

  it.live('does not call directoryCreated when a new tab resumes a session', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.open({ ...tabSpec, resume: Option.some(SESSION) })

        assert.deepStrictEqual(seen, [])
      })
    )
  )

  it.live('calls directoryCreated for a reattached worktree only when its folder was missing', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const present = { ...CALM_OTTER, path: '/trees/present' }
        const { runs } = yield* worktreeWorld(rows, new Set([present.path])).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))
        const reattach = (info: WorktreeInfo, runId: string) =>
          runs.open({
            ...tabSpec,
            runId,
            resume: Option.some(SESSION),
            worktree: { _tag: 'Reattach', info }
          })

        yield* reattach(present, RUN)
        yield* reattach(CALM_OTTER, STARTED)

        assert.deepStrictEqual(seen, ['scripts:created:/trees/calm-otter:true'])
      })
    )
  )

  it.live('never calls directoryCreated for a run started with no tab', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.start(startOptions)

        assert.deepStrictEqual(seen, [])
      })
    )
  )

  it.live('calls directoryCreated once at the next open after markDirectoryCreated', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.retire(RUN, 'archived')
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.markDirectoryCreated(RUN)
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)
        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, ['scripts:created:/repo:false'])
      })
    )
  )

  it.live('opens the run and calls the later hooks when a hook dies', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook({
          opened: () => Effect.die('broken hook'),
          directoryCreated: () => Effect.die('broken hook'),
          ending: () => Effect.die('broken hook')
        })
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.open(tabSpec)

        assert.deepStrictEqual(
          [yield* runs.isLive(RUN), seen],
          [true, ['scripts:created:/repo:false']]
        )
      })
    )
  )

  it.live('stops calling a hook once the scope that added it closes', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        const scope = yield* Scope.make()
        yield* runs.addLifecycleHook(recordingHook('scripts', seen)).pipe(Scope.provide(scope))

        yield* Scope.close(scope, Exit.void)
        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, [])
      })
    )
  )

  it.live('closes the run, then calls every ending hook in the order they were added', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* worktreeWorld(rows).registry
        yield* runs.open({ ...tabSpec, worktree: { _tag: 'Create', label: 'Tab: repo' } })
        yield* runs.addLifecycleHook({
          ...recordingHook('first', seen),
          ending: (directory) =>
            Effect.flatMap(runs.isLive(RUN), (live) =>
              Effect.sync(() => void seen.push(`first:ending:${directory.directory}:live=${live}`))
            )
        })
        yield* runs.addLifecycleHook(recordingHook('second', seen))

        yield* runs.end(RUN)

        assert.deepStrictEqual(seen, [
          'first:ending:/trees/calm-otter:live=false',
          'second:ending:/trees/calm-otter'
        ])
      })
    )
  )

  it.live('runs no ending hook twice when the run is ended again', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.end(RUN)
        yield* runs.end(RUN)

        assert.deepStrictEqual(seen, ['scripts:ending:/repo'])
      })
    )
  )

  it.live('runs no ending hook for a run with no row', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.addLifecycleHook(recordingHook('scripts', seen))

        yield* runs.end(RUN)

        assert.deepStrictEqual(seen, [])
      })
    )
  )

  it.live('leaves an ending run closed when a message is sent to it before it retires', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.open(tabSpec)

        yield* runs.end(RUN)
        yield* runs.send(RUN, 'are you there?', 'queue')
        const refused = yield* runs.open(tabSpec).pipe(Effect.flip)

        assert.deepStrictEqual(
          [
            yield* runs.isLive(RUN),
            world.sessions.length,
            refused._tag,
            attentionsOf(world.appended)
          ],
          [false, 1, 'RunEndingError', []]
        )
      })
    )
  )

  it.live('opens a run again after it is ended and retired as archived', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.end(RUN).pipe(Effect.andThen(runs.retire(RUN, 'archived')), Effect.scoped)

        yield* runs.open(tabSpec)

        assert.isTrue(yield* runs.isLive(RUN))
      })
    )
  )

  it.live(
    'opens the run and runs its ending hooks again after an end whose scope closed without retiring',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          const seen: Array<string> = []
          const { runs } = yield* makeWorld(rows).registry
          yield* runs.open(tabSpec)
          yield* runs.addLifecycleHook(recordingHook('scripts', seen))
          yield* runs.end(RUN).pipe(Effect.scoped)

          yield* runs.open(tabSpec)
          yield* runs.end(RUN).pipe(Effect.scoped)

          assert.deepStrictEqual(seen, ['scripts:ending:/repo', 'scripts:ending:/repo'])
        })
      )
  )

  it.live('keeps the directory-created mark until a hook has run', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const seen: Array<string> = []
        const { runs } = yield* makeWorld(rows).registry
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)
        yield* runs.markDirectoryCreated(RUN)
        yield* runs.open(tabSpec)
        yield* runs.close(RUN)

        yield* runs.addLifecycleHook(recordingHook('scripts', seen))
        yield* runs.open(tabSpec)

        assert.deepStrictEqual(seen, ['scripts:created:/repo:false'])
      })
    )
  )
})

describe('run holds', () => {
  it.live("holds the session's turns until the hold's scope closes", () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.open(tabSpec)
        const scope = yield* Scope.make()

        yield* runs.holdRun(RUN).pipe(Scope.provide(scope))
        const whileHeld = [...(world.sessions[0]?.calls ?? [])]
        yield* Scope.close(scope, Exit.void)

        assert.deepStrictEqual(
          [whileHeld, world.sessions[0]?.calls],
          [['holdTurns'], ['holdTurns', 'releaseTurns']]
        )
      })
    )
  )

  it.live('shows the failure while a failing hold is open and clears it when it closes', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry
        yield* runs.open(tabSpec)
        const scope = yield* Scope.make()

        yield* runs
          .holdRun(RUN, { failure: 'Setup failed: install (exit 1)' })
          .pipe(Scope.provide(scope))
        yield* Scope.close(scope, Exit.void)

        const attentions = yield* eventually(
          Effect.sync(() => attentionsOf(world.appended)),
          (seen) => seen.length >= 2
        )
        assert.deepStrictEqual(attentions, ['Errored:Setup failed: install (exit 1)', 'Idle'])
      })
    )
  )

  it.live(
    'keeps a failure another hold set when a later failing hold closes',
    () =>
      withRows((rows) =>
        Effect.gen(function* () {
          const world = makeWorld(rows)
          const { runs } = yield* world.registry
          yield* runs.open(tabSpec)
          const first = yield* Scope.make()
          const second = yield* Scope.make()
          yield* runs.holdRun(RUN, { failure: 'Setup failed: install' }).pipe(Scope.provide(first))

          yield* runs.holdRun(RUN, { failure: 'Setup failed: migrate' }).pipe(Scope.provide(second))
          yield* Scope.close(second, Exit.void)

          const attentions = yield* eventually(
            Effect.sync(() => attentionsOf(world.appended)),
            (seen) => seen.length >= 2
          )
          assert.deepStrictEqual(attentions, ['Errored:Setup failed: install'])
        })
      ),
    15_000
  )

  it.live('does nothing for a run that is not live', () =>
    withRows((rows) =>
      Effect.gen(function* () {
        const world = makeWorld(rows)
        const { runs } = yield* world.registry

        yield* runs.holdRun(RUN, { failure: 'Setup failed' }).pipe(Effect.scoped)

        assert.deepStrictEqual([world.sessions.length, attentionsOf(world.appended)], [0, []])
      })
    )
  )
})
