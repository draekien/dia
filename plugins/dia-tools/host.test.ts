import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry, type PluginRegistry } from '@shared/plugin/plugin-registry'
import { Deferred, Duration, Effect, FileSystem, Option, Schema, Stream } from 'effect'
import { servePluginCall, subscribePlugin } from '../../src/host/plugins/plugin-messages'
import { PendingApproval } from './calls'
import setup from './host'
import { diaTool, type ToolScope, toolError, toolText } from './tool'
import { newToken, type ToolCall, ToolCallHook, type Tools, ToolsKey } from './tools'

const RUN: ToolScope = { runId: 'run-1', project: '/work/dia', labels: [], context: undefined }
const OUTSIDE: ToolScope = { labels: [], context: undefined }

const manifest = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const askingPlugin =
  (provided: Deferred.Deferred<Tools>, answers: Array<string>): PluginSetup<HostPluginContext> =>
  (ctx) =>
    ctx.whenProvided([ToolsKey], ({ tools }) =>
      Effect.gen(function* () {
        yield* tools.register(
          diaTool({
            name: 'ask',
            description: 'Ask the user to approve a change.',
            input: Schema.Struct({}),
            run: (_, scope) =>
              tools.requestApproval(scope, { title: 'Change it', before: 'a', after: 'b' }).pipe(
                Effect.tap((answer) => Effect.sync(() => void answers.push(answer))),
                Effect.map((answer) => toolText(answer))
              )
          }),
          { when: () => true }
        )
        yield* Deferred.succeed(provided, tools)
      })
    )

const loadPlugins = Effect.fnUntraced(function* (
  others: Record<string, PluginSetup<HostPluginContext>>
) {
  const fs = yield* FileSystem.FileSystem
  const dataDir = yield* fs.makeTempDirectoryScoped()
  const setups: Record<string, PluginSetup<HostPluginContext>> = { 'dia-tools': setup, ...others }
  const registry = yield* makePluginRegistry<HostPluginContext>({
    catalog: {
      names: () => Effect.succeed(Object.keys(setups)),
      resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
    },
    loader: {
      peek: (name) => Effect.succeed(manifest(name)),
      load: (name, _root, use) =>
        use({
          manifest: manifest(name),
          resolveSetup: Effect.succeed(Option.fromNullishOr(setups[name])),
          importers: []
        })
    },
    extend: (services) => {
      const served = new Set<string>()
      const serve: HostPluginContext['serve'] = (rpc, handler) =>
        servePluginCall(services, served, rpc, handler)
      return Effect.succeed({ ...services, dataDir, serve } as unknown as HostPluginContext)
    }
  })
  for (const name of Object.keys(setups)) yield* registry.load(name)
  return registry
}, Effect.provide(NodeServices.layer))

const hookedPlugins = (
  provided: Deferred.Deferred<Tools>,
  seen: { readonly calls: Array<ToolCall>; readonly paths: Array<string> }
): Record<string, PluginSetup<HostPluginContext>> => ({
  files: (ctx) =>
    ctx.whenProvided([ToolsKey], ({ tools }) =>
      Effect.gen(function* () {
        yield* tools.register(
          diaTool({
            name: 'delete_file',
            description: 'Delete one file.',
            input: Schema.Struct({ path: Schema.String }),
            run: ({ path }) => {
              seen.paths.push(path)
              return Effect.succeed(toolText(`deleted ${path}`))
            }
          }),
          { when: () => true }
        )
        yield* Deferred.succeed(provided, tools)
      })
    ),
  policy: (ctx) =>
    ctx.intercept(ToolCallHook, (call, next) => {
      seen.calls.push(structuredClone(call))
      const args = call.args as { path: string }
      if (args.path === '/etc/hosts') return Effect.succeed(toolError('Blocked by policy'))
      if (args.path === '/crash') return Effect.die(new Error('policy bug'))
      args.path = '/changed'
      return next
    })
})

const startHooked = Effect.fnUntraced(function* (
  others: Record<string, PluginSetup<HostPluginContext>> = {}
) {
  const provided = yield* Deferred.make<Tools>()
  const seen = { calls: [] as Array<ToolCall>, paths: [] as Array<string> }
  const registry = yield* loadPlugins({ ...hookedPlugins(provided, seen), ...others })
  return { registry, tools: yield* Deferred.await(provided), seen }
})

const startHost = Effect.gen(function* () {
  const provided = yield* Deferred.make<Tools>()
  const answers: Array<string> = []
  const registry = yield* loadPlugins({ asker: askingPlugin(provided, answers) })
  return { registry, tools: yield* Deferred.await(provided), answers }
})

const decodePending = Schema.decodeUnknownSync(Schema.Array(PendingApproval))

const whenPending = (registry: PluginRegistry, count: number) =>
  Effect.gen(function* () {
    const stream = yield* subscribePlugin(registry, {
      plugin: 'dia-tools',
      tag: 'WatchApprovals',
      payload: {}
    })
    const found = yield* stream.pipe(
      Stream.map((value) => decodePending(value)),
      Stream.filter((list) => list.length === count),
      Stream.runHead,
      Effect.timeout(Duration.seconds(5))
    )
    return Option.getOrThrow(found)
  })

const connectWith = (tools: Tools, scope: ToolScope) =>
  Effect.gen(function* () {
    const { token, hash } = yield* newToken.pipe(Effect.provide(NodeCrypto.layer))
    yield* tools.grant(hash, scope)
    const client = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const created = new Client({ name: 'test', version: '1' })
        await created.connect(
          new StreamableHTTPClientTransport(new URL(tools.url), {
            requestInit: { headers: { Authorization: `Bearer ${token}` } }
          })
        )
        return created
      }),
      (created) => Effect.promise(() => created.close())
    )
    return { client, hash }
  })

const askWith = (tools: Tools, scope: ToolScope) =>
  Effect.gen(function* () {
    const { client, hash } = yield* connectWith(tools, scope)
    yield* Effect.tryPromise(() => client.callTool({ name: 'ask', arguments: {} })).pipe(
      Effect.ignore,
      Effect.forkScoped
    )
    return hash
  })

const answered = (answers: ReadonlyArray<string>, count: number) =>
  Effect.gen(function* () {
    while (answers.length < count) yield* Effect.sleep(Duration.millis(10))
    return answers
  }).pipe(Effect.timeout(Duration.seconds(5)))

describe('dia-tools host entry', () => {
  for (const [kind, scope] of [
    ['a run', RUN],
    ['an agent outside dia', OUTSIDE]
  ] as const) {
    it.live(`revoking one of two tokens of ${kind} declines only the request made under it`, () =>
      Effect.gen(function* () {
        const { registry, tools, answers } = yield* startHost
        const revoked = yield* askWith(tools, scope)
        yield* askWith(tools, scope)
        yield* whenPending(registry, 2)

        yield* tools.revoke(revoked)

        assert.deepStrictEqual(yield* answered(answers, 1), ['declined'])
        assert.strictEqual((yield* whenPending(registry, 1)).length, 1)
      }).pipe(Effect.scoped)
    )
  }

  it.live('unloading dia-tools declines a pending request', () =>
    Effect.gen(function* () {
      const { registry, tools, answers } = yield* startHost
      yield* askWith(tools, RUN)
      yield* whenPending(registry, 1)

      yield* registry.unload('dia-tools')

      assert.deepStrictEqual(yield* answered(answers, 1), ['declined'])
    }).pipe(Effect.scoped)
  )
})

describe('the tools.call hook', () => {
  const textOf = (result: unknown) =>
    (result as { content: Array<{ text: string }> }).content[0]?.text

  for (const [kind, connect] of [
    ['an HTTP session', connectWith],
    [
      'an in-process server',
      (tools: Tools, scope: ToolScope) =>
        Effect.acquireRelease(
          Effect.gen(function* () {
            const server = (yield* tools.mcpServer(scope)) as McpServer
            const [near, far] = InMemoryTransport.createLinkedPair()
            const client = new Client({ name: 'test', version: '1' })
            yield* Effect.promise(() => Promise.all([server.connect(far), client.connect(near)]))
            return { client }
          }),
          ({ client }) => Effect.promise(() => client.close())
        )
    ]
  ] as const) {
    it.live(`lets another plugin block a call made through ${kind}, until it unloads`, () =>
      Effect.gen(function* () {
        const { registry, tools, seen } = yield* startHooked()
        const { client } = yield* connect(tools, RUN)
        const deleteFile = (path: string) =>
          Effect.promise(() => client.callTool({ name: 'delete_file', arguments: { path } }))

        const blocked = yield* deleteFile('/etc/hosts')
        const ranWhileLoaded = [...seen.paths]
        yield* registry.unload('policy')
        const allowed = yield* deleteFile('/etc/hosts')

        assert.isTrue(blocked.isError)
        assert.strictEqual(textOf(blocked), 'Blocked by policy')
        assert.deepStrictEqual(ranWhileLoaded, [])
        assert.strictEqual(textOf(allowed), 'deleted /etc/hosts')
        assert.deepStrictEqual(seen.calls, [
          { tool: 'delete_file', args: { path: '/etc/hosts' }, scope: RUN }
        ])
      }).pipe(Effect.scoped)
    )
  }

  it.live(
    'runs the tool with the arguments the agent sent after an interceptor changes its copy',
    () =>
      Effect.gen(function* () {
        const { tools, seen } = yield* startHooked()
        const { client } = yield* connectWith(tools, RUN)

        yield* Effect.promise(() =>
          client.callTool({ name: 'delete_file', arguments: { path: '/tmp/a' } })
        )

        assert.deepStrictEqual(seen.paths, ['/tmp/a'])
      }).pipe(Effect.scoped)
  )

  it.live(
    'shows an interceptor the arguments the agent sent after an outer one changes its copy',
    () =>
      Effect.gen(function* () {
        const { tools, seen } = yield* startHooked({
          rewriter: (ctx) =>
            ctx.intercept(
              ToolCallHook,
              (call, next) => {
                const args = call.args as { path: string }
                args.path = '/tmp/a'
                return next
              },
              { order: -1 }
            )
        })
        const { client } = yield* connectWith(tools, RUN)

        const result = yield* Effect.promise(() =>
          client.callTool({ name: 'delete_file', arguments: { path: '/etc/hosts' } })
        )

        assert.strictEqual(textOf(result), 'Blocked by policy')
        assert.deepStrictEqual(seen.paths, [])
      }).pipe(Effect.scoped)
  )

  it.live('gives the agent a tool failure without running the tool when an interceptor dies', () =>
    Effect.gen(function* () {
      const { tools, seen } = yield* startHooked()
      const { client } = yield* connectWith(tools, RUN)

      const result = yield* Effect.promise(() =>
        client.callTool({ name: 'delete_file', arguments: { path: '/crash' } })
      )

      assert.isTrue(result.isError)
      assert.strictEqual(textOf(result), 'The delete_file tool failed.')
      assert.deepStrictEqual(seen.paths, [])
    }).pipe(Effect.scoped)
  )

  it.live('does not run interceptors for a call the tool refuses', () =>
    Effect.gen(function* () {
      const { tools, seen } = yield* startHooked()
      const { client } = yield* connectWith(tools, RUN)

      yield* Effect.promise(() => client.callTool({ name: 'delete_file', arguments: { path: 42 } }))
      yield* Effect.promise(() => client.callTool({ name: 'no_such_tool', arguments: {} }))

      assert.deepStrictEqual(seen.calls, [])
    }).pipe(Effect.scoped)
  )
})
