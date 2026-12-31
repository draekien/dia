import type { HostPluginContext, PluginServices } from '@dia/plugin'
import { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import { assert, describe, it } from '@effect/vitest'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import { fakeUse } from '@shared/plugin/plugin-registry.fake'
import { Effect, Fiber, Option, Stream, SubscriptionRef } from 'effect'
import {
  callPlugin,
  servePluginCall,
  subscribePlugin
} from '../../src/host/plugins/plugin-messages'
import type { PaneWorkspace } from './pane-workspace'
import { serveWorkspaceCalls } from './serve-calls'
import {
  AgentItem,
  AgentName,
  DirectoryNotFoundError,
  EMPTY_WORKSPACE,
  ProjectId,
  ProjectNotFoundError,
  ProjectRemoved,
  Removed,
  TabNotFoundError,
  type Workspace,
  WorkspaceProblemError,
  WorktreeNotRemovedError
} from './workspace'

const PLUGIN = 'dia-workspace'
const PANE_ID = '00000000-0000-4000-8000-00000000000a'
const OTHER_PANE_ID = '00000000-0000-4000-8000-00000000000b'
const STUCK_PANE_ID = '00000000-0000-4000-8000-00000000000c'
const PROJECT_ID = ProjectId.make('00000000-0000-4000-8000-0000000000aa')
const OTHER_PROJECT_ID = ProjectId.make('00000000-0000-4000-8000-0000000000bb')

const createTabPayload = {
  projectId: PROJECT_ID,
  paneId: PANE_ID,
  name: 'heron',
  model: 'sonnet',
  backend: 'other',
  thinkingLevel: 'high',
  permissionMode: 'acceptEdits',
  worktree: { base: null },
  firstMessage: null
}

const serve = Effect.fnUntraced(function* (options: { readonly createTabFails?: boolean } = {}) {
  const calls: Array<string> = []
  const problemReads = { count: 0, fail: false }
  const workspaceRef = yield* SubscriptionRef.make<Workspace>(EMPTY_WORKSPACE)

  const retire = (operation: string, paneId: string) =>
    paneId === STUCK_PANE_ID
      ? Effect.fail(
          new WorktreeNotRemovedError({ paneId, path: '/worktrees/stuck', reason: 'locked' })
        )
      : paneId === PANE_ID
        ? Effect.sync(() => void calls.push(`${operation}:${paneId}`))
        : Effect.fail(new TabNotFoundError({ paneId }))

  const workspace: PaneWorkspace['Service'] = {
    changes: SubscriptionRef.changes(workspaceRef),
    getWorkspace: SubscriptionRef.get(workspaceRef),
    registerProject: (projectId, directory) =>
      directory === '/missing'
        ? Effect.fail(new DirectoryNotFoundError({ directory }))
        : Effect.sync(() => void calls.push(`registerProject:${projectId}:${directory}`)),
    listImportableSessions: (projectId) =>
      projectId === PROJECT_ID
        ? Effect.succeed([])
        : Effect.fail(new ProjectNotFoundError({ projectId })),
    importSessions: (projectId, sessionIds) =>
      Effect.sync(() => {
        calls.push(`importSessions:${projectId}:${sessionIds.join(',')}`)
        return sessionIds.length
      }),
    importTab: () => Effect.die(new Error('importTab not used by these tests')),
    moveProject: (projectId, toIndex) =>
      Effect.sync(() => void calls.push(`moveProject:${projectId}:${toIndex}`)),
    removeProject: (projectId, force) =>
      projectId === PROJECT_ID
        ? Stream.fromIterable([
            Removed.make({
              item: AgentItem.make({
                paneId: PANE_ID,
                name: AgentName.make(force ? 'forced' : 'heron')
              })
            }),
            ProjectRemoved.make({})
          ])
        : Stream.fail(new ProjectNotFoundError({ projectId })),
    createTab: (request) =>
      options.createTabFails
        ? Effect.fail(new ProjectNotFoundError({ projectId: request.projectId }))
        : Effect.sync(() => void calls.push(`createTab:${JSON.stringify(request)}`)),
    renameTab: (paneId, name) => Effect.sync(() => void calls.push(`renameTab:${paneId}:${name}`)),
    archiveTab: (paneId) => retire('archiveTab', paneId),
    deleteTab: (paneId) => retire('deleteTab', paneId),
    unarchiveTab: (paneId) =>
      paneId === OTHER_PANE_ID
        ? Effect.fail(new TabNotFoundError({ paneId }))
        : Effect.sync(() => void calls.push(`unarchiveTab:${paneId}`)),
    selectTab: (paneId) => Effect.sync(() => void calls.push(`selectTab:${paneId ?? 'none'}`)),
    setThinkingLevel: () => Effect.void,
    setPermissionMode: () => Effect.void,
    setModel: (paneId, model) => Effect.sync(() => void calls.push(`setModel:${paneId}:${model}`))
  }

  const provided = new Map<string, unknown>()
  const services = {
    name: PLUGIN,
    provide: (key: unknown, value: unknown) =>
      Effect.sync(() => void provided.set(String(key), value))
  } as unknown as PluginServices
  const served = new Set<string>()
  const ctx = {
    serve: (rpc: never, handler: never) => servePluginCall(services, served, rpc, handler)
  } as unknown as HostPluginContext
  yield* serveWorkspaceCalls(ctx, {
    workspace,
    problems: {
      list: Effect.suspend(() => {
        problemReads.count += 1
        return problemReads.fail
          ? Effect.fail(new WorkspaceProblemError({ reason: 'locked' }))
          : Effect.succeed([])
      }),
      deleteUnreadable: (row) =>
        Effect.sync(() => void calls.push(`deleteUnreadable:${row.kind}:${row.id}`)),
      resolveImportConflict: (agentId, resolution) =>
        Effect.sync(() => void calls.push(`resolveImportConflict:${agentId}:${resolution}`))
    },
    saveStatus: { report: () => Effect.void, changes: Stream.make(null) },
    onEvent: () => Effect.void
  })
  const registry: Pick<PluginRegistry, 'use'> = {
    use: fakeUse((key) => Option.fromNullishOr(provided.get(key)))
  }

  let callCount = 0
  const call = (tag: string, payload: unknown = {}, id = `call-${++callCount}`) =>
    callPlugin(registry, { plugin: PLUGIN, tag, payload, call: { id, resent: false } })
  const follow = (tag: string, payload: unknown = {}) =>
    subscribePlugin(registry, { plugin: PLUGIN, tag, payload })

  return { calls, call, follow, workspaceRef, problemReads }
})

const failureOf = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (failure) =>
    typeof failure === 'object' && failure !== null && 'error' in failure ? failure.error : failure
  )

describe('dia-workspace calls', () => {
  it.effect('delivers the pane id and model of a SetModel unchanged, once per call id', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()
      const payload = { paneId: PANE_ID, model: 'claude-opus-5' }

      yield* call('SetModel', payload, 'same')
      yield* call('SetModel', payload, 'same')

      assert.deepStrictEqual(calls, [`setModel:${PANE_ID}:claude-opus-5`])
    }).pipe(Effect.scoped)
  )

  it.effect('delivers every CreateTab payload field to the workspace unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('CreateTab', createTabPayload)

      assert.deepStrictEqual(calls, [`createTab:${JSON.stringify(createTabPayload)}`])
    }).pipe(Effect.scoped)
  )

  it.effect('creates one tab when a CreateTab is resent under the same call id', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('CreateTab', createTabPayload, 'same')
      yield* call('CreateTab', createTabPayload, 'same')

      assert.strictEqual(calls.length, 1)
    }).pipe(Effect.scoped)
  )

  it.effect('fails CreateTab with CreateTabFailed naming the pane and the reason', () =>
    Effect.gen(function* () {
      const { call } = yield* serve({ createTabFails: true })

      const error = yield* failureOf(call('CreateTab', createTabPayload))

      assert.deepStrictEqual(error, {
        _tag: 'CreateTabFailed',
        paneId: PANE_ID,
        reason: String(new ProjectNotFoundError({ projectId: PROJECT_ID }))
      })
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the project id and index of a MoveProject unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('MoveProject', { projectId: PROJECT_ID, toIndex: 2 })

      assert.deepStrictEqual(calls, [`moveProject:${PROJECT_ID}:2`])
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the pane id and name of a RenameTab unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('RenameTab', { paneId: PANE_ID, name: 'quiet-heron' })

      assert.deepStrictEqual(calls, [`renameTab:${PANE_ID}:quiet-heron`])
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the pane id of a SelectTab, and no tab for none, unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('SelectTab', { paneId: PANE_ID })
      yield* call('SelectTab', { paneId: null })

      assert.deepStrictEqual(calls, [`selectTab:${PANE_ID}`, 'selectTab:none'])
    }).pipe(Effect.scoped)
  )

  it.effect('returns the reason RegisterProject refused a directory as a typed error', () =>
    Effect.gen(function* () {
      const { call } = yield* serve()

      const error = yield* failureOf(
        call('RegisterProject', { projectId: PROJECT_ID, directory: '/missing' })
      )

      assert.deepStrictEqual(error, { _tag: 'DirectoryNotFoundError', directory: '/missing' })
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the project id and session ids of an ImportSessions unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('ImportSessions', {
        projectId: PROJECT_ID,
        sessionIds: [SessionId.make('session-a'), SessionId.make('session-b')]
      })

      assert.deepStrictEqual(calls, [`importSessions:${PROJECT_ID}:session-a,session-b`])
    }).pipe(Effect.scoped)
  )

  it.effect('returns an unknown project of ListImportableSessions as a typed error', () =>
    Effect.gen(function* () {
      const { call } = yield* serve()

      const error = yield* failureOf(
        call('ListImportableSessions', { projectId: OTHER_PROJECT_ID })
      )

      assert.deepStrictEqual(error, {
        _tag: 'ProjectNotFoundError',
        projectId: OTHER_PROJECT_ID
      })
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the pane id of an ArchiveTab, a DeleteTab and an UnarchiveTab', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('ArchiveTab', { paneId: PANE_ID })
      yield* call('DeleteTab', { paneId: PANE_ID })
      yield* call('UnarchiveTab', { paneId: PANE_ID })

      assert.deepStrictEqual(calls, [
        `archiveTab:${PANE_ID}`,
        `deleteTab:${PANE_ID}`,
        `unarchiveTab:${PANE_ID}`
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('succeeds an ArchiveTab, DeleteTab and UnarchiveTab for a tab already gone', () =>
    Effect.gen(function* () {
      const { call } = yield* serve()

      const results = yield* Effect.all(
        ['ArchiveTab', 'DeleteTab', 'UnarchiveTab'].map((tag) =>
          Effect.result(call(tag, { paneId: OTHER_PANE_ID }))
        )
      )

      assert.deepStrictEqual(
        results.map((result) => result._tag),
        ['Success', 'Success', 'Success']
      )
    }).pipe(Effect.scoped)
  )

  it.effect('returns a worktree that DeleteTab could not remove as a typed error', () =>
    Effect.gen(function* () {
      const { call } = yield* serve()

      const error = yield* failureOf(call('DeleteTab', { paneId: STUCK_PANE_ID }))

      assert.deepStrictEqual(error, {
        _tag: 'WorktreeNotRemovedError',
        paneId: STUCK_PANE_ID,
        path: '/worktrees/stuck',
        reason: 'locked'
      })
    }).pipe(Effect.scoped)
  )

  it.effect('delivers the row of a delete and the conflict of a resolution unchanged', () =>
    Effect.gen(function* () {
      const { calls, call } = yield* serve()

      yield* call('DeleteUnreadableRow', { kind: 'agent', id: PANE_ID })
      yield* call('ResolveImportConflict', { agentId: OTHER_PANE_ID, resolution: 'discard' })

      assert.deepStrictEqual(calls, [
        `deleteUnreadable:agent:${PANE_ID}`,
        `resolveImportConflict:${OTHER_PANE_ID}:discard`
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('answers the reads that take no payload', () =>
    Effect.gen(function* () {
      const { call } = yield* serve()

      const results = [yield* call('GetWorkspace'), yield* call('ListWorkspaceProblems')]

      assert.deepStrictEqual(results, [{ projects: [], visibleTab: null }, []])
    }).pipe(Effect.scoped)
  )

  it.effect('streams the removal progress of RemoveProject with its force flag', () =>
    Effect.gen(function* () {
      const { follow } = yield* serve()

      const progress = yield* Stream.runCollect(
        yield* follow('RemoveProject', { projectId: PROJECT_ID, force: true })
      )

      assert.deepStrictEqual(progress, [
        { _tag: 'Removed', item: { _tag: 'AgentItem', paneId: PANE_ID, name: 'forced' } },
        { _tag: 'ProjectRemoved' }
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('reads the problems again when a tab closes, and not when another tab is shown', () =>
    Effect.gen(function* () {
      const { follow, workspaceRef, problemReads } = yield* serve()
      const project = {
        project: {
          projectId: PROJECT_ID,
          directory: '/repo',
          displayName: 'repo',
          isGitRepo: true
        },
        tabs: [{ name: 'heron', config: { paneId: PANE_ID } }]
      } as unknown as Workspace['projects'][number]
      yield* SubscriptionRef.set(workspaceRef, { projects: [project], visibleTab: null })
      yield* (yield* follow('FollowWorkspaceProblems')).pipe(
        Stream.runDrain,
        Effect.forkScoped({ startImmediately: true })
      )
      const settle = Effect.repeat(Effect.yieldNow, { times: 20 })
      const readsAfter = (workspace: Workspace) =>
        Effect.gen(function* () {
          yield* settle
          const before = problemReads.count
          yield* SubscriptionRef.set(workspaceRef, workspace)
          yield* settle
          return problemReads.count - before
        })

      const shown = yield* readsAfter({ projects: [project], visibleTab: PANE_ID })
      const closed = yield* readsAfter({
        projects: [{ ...project, tabs: [] }],
        visibleTab: null
      })

      assert.deepStrictEqual({ shown, closed }, { shown: 0, closed: 1 })
    }).pipe(Effect.scoped)
  )

  it.effect('keeps following the problems after a read of them fails', () =>
    Effect.gen(function* () {
      const { call, follow, problemReads } = yield* serve()
      problemReads.fail = true
      const listed = yield* (yield* follow('FollowWorkspaceProblems')).pipe(
        Stream.runHead,
        Effect.forkScoped({ startImmediately: true })
      )
      yield* Effect.repeat(Effect.yieldNow, { times: 20 })
      const failedReads = problemReads.count
      problemReads.fail = false

      yield* call('ResolveImportConflict', { agentId: PANE_ID, resolution: 'discard' })

      assert.isAbove(failedReads, 0)
      assert.deepStrictEqual(yield* Fiber.join(listed), Option.some([]))
    }).pipe(Effect.scoped)
  )

  it.effect('follows the workspace with a snapshot first and then each change', () =>
    Effect.gen(function* () {
      const { follow, workspaceRef } = yield* serve()
      const updates = yield* (yield* follow('FollowWorkspace')).pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkScoped({ startImmediately: true })
      )
      yield* Effect.yieldNow

      const project = {
        projectId: PROJECT_ID,
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'repo',
        isGitRepo: true
      }
      yield* SubscriptionRef.set(workspaceRef, {
        projects: [{ project, tabs: [] }],
        visibleTab: null
      })

      assert.deepStrictEqual(yield* Fiber.join(updates), [
        { _tag: 'WorkspaceSnapshot', workspace: { projects: [], visibleTab: null } },
        {
          _tag: 'WorkspaceUpdated',
          workspace: { projects: [{ project, tabs: [] }], visibleTab: null }
        }
      ])
    }).pipe(Effect.scoped)
  )
})
