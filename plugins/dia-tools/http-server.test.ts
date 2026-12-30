import { type DiaTool, diaTool, type ToolScope, toolError, toolImage, toolText } from '@dia/plugin'
import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import { assert, describe, it } from '@effect/vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CallToolResultSchema,
  ToolListChangedNotificationSchema
} from '@modelcontextprotocol/sdk/types.js'
import { Deferred, Effect, Fiber, Option, Schema, Stream } from 'effect'
import { type Approvals, makeApprovals } from './approvals'
import { MCP_HOST, MCP_PATH, serveMcp } from './http-server'
import { makeToolRegistry } from './registry'
import { newToken } from './tools'

const ISSUE_RUN: ToolScope = {
  runId: 'run-1',
  project: '/work/dia',
  labels: ['issue'],
  context: { issueId: 'issue-7' }
}
const OTHER_RUN: ToolScope = { runId: 'run-2', labels: [], context: undefined }

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' }
  }
}

const isIssueRun = (scope: ToolScope) => scope.labels.includes('issue')

const echoTool = (received: Array<unknown>): DiaTool =>
  diaTool({
    name: 'echo',
    description: 'Echo the text back.',
    input: Schema.Struct({ text: Schema.String }),
    run: (input, scope) =>
      Effect.sync(() => {
        received.push(scope.context)
        return toolText(`echo: ${input.text}`)
      })
  })

const serve = Effect.gen(function* () {
  const registry = yield* makeToolRegistry
  const endpoint = yield* serveMcp(registry, (_key, _input, operation) => operation, 0)
  const url = new URL(`http://${MCP_HOST}:${endpoint.port}${MCP_PATH}`)
  const grantNew = (scope: ToolScope) =>
    Effect.gen(function* () {
      const { token, hash } = yield* newToken
      yield* registry.grant(hash, scope)
      return { token, hash }
    }).pipe(Effect.provide(NodeCrypto.layer))
  return { registry, endpoint, url, grantNew }
}).pipe(Effect.provide(NodeCrypto.layer))

const connect = (url: URL, token: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const client = new Client({ name: 'test', version: '1' })
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { Authorization: `Bearer ${token}` } }
        })
      )
      return client
    }),
    (client) => Effect.promise(() => client.close())
  )

const post = (url: URL, headers: Record<string, string>) =>
  Effect.promise(() =>
    // @effect-diagnostics-next-line globalFetchInEffect:off -- the test sends raw HTTP requests as a local process would.
    fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers
      },
      body: JSON.stringify(INITIALIZE)
    })
  )

describe('the dia tools MCP endpoint', () => {
  it.effect('lists a tool to a run its scope accepts and passes the run context to it', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const received: Array<unknown> = []
      yield* env.registry.register(echoTool(received), { when: isIssueRun })
      const { token } = yield* env.grantNew(ISSUE_RUN)
      const client = yield* connect(env.url, token)

      const listed = yield* Effect.promise(() => client.listTools())
      const result = yield* Effect.promise(() =>
        client.callTool({ name: 'echo', arguments: { text: 'hi' } })
      )

      assert.deepStrictEqual(
        listed.tools.map((tool) => tool.name),
        ['echo']
      )
      assert.deepStrictEqual(result.content, [{ type: 'text', text: 'echo: hi' }])
      assert.deepStrictEqual(received, [{ issueId: 'issue-7' }])
    }).pipe(Effect.scoped)
  )

  it.effect('hides a tool from a run its scope does not accept and refuses its call', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const received: Array<unknown> = []
      yield* env.registry.register(echoTool(received), { when: isIssueRun })
      const { token } = yield* env.grantNew(OTHER_RUN)
      const client = yield* connect(env.url, token)

      const listed = yield* Effect.promise(() => client.listTools())
      const result = yield* Effect.promise(() =>
        client.callTool({ name: 'echo', arguments: { text: 'hi' } })
      )

      assert.deepStrictEqual(listed.tools, [])
      assert.isTrue(result.isError)
      assert.deepStrictEqual(received, [])
    }).pipe(Effect.scoped)
  )

  it.effect('returns invalid input to the agent as an error without running the tool', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const received: Array<unknown> = []
      yield* env.registry.register(echoTool(received), { when: isIssueRun })
      const { token } = yield* env.grantNew(ISSUE_RUN)
      const client = yield* connect(env.url, token)

      const result = yield* Effect.promise(() =>
        client.callTool({ name: 'echo', arguments: { text: 42 } })
      )

      assert.isTrue(result.isError)
      assert.deepStrictEqual(received, [])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'returns a text block then an image block to the agent in the order the tool gave',
    () =>
      Effect.gen(function* () {
        const env = yield* serve
        const pngSignature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47)
        yield* env.registry.register(
          diaTool({
            name: 'snapshot',
            description: 'Return a caption and an image.',
            input: Schema.Struct({}),
            run: () =>
              Effect.succeed({
                content: [
                  { type: 'text', text: 'Rendered 720×612 px.' },
                  toolImage(pngSignature, 'image/png')
                ],
                isError: false
              })
          }),
          { when: isIssueRun }
        )
        const { token } = yield* env.grantNew(ISSUE_RUN)
        const client = yield* connect(env.url, token)

        const result = yield* Effect.promise(() => client.callTool({ name: 'snapshot' }))

        assert.deepStrictEqual(result.content, [
          { type: 'text', text: 'Rendered 720×612 px.' },
          { type: 'image', mimeType: 'image/png', data: 'iVBORw==' }
        ])
        assert.isUndefined(result.isError)
      }).pipe(Effect.scoped)
  )

  it.effect('marks a toolError result as an error and keeps its text', () =>
    Effect.gen(function* () {
      const env = yield* serve
      yield* env.registry.register(
        diaTool({
          name: 'fail',
          description: 'Always fail.',
          input: Schema.Struct({}),
          run: () => Effect.succeed(toolError('Nothing to do.'))
        }),
        { when: isIssueRun }
      )
      const { token } = yield* env.grantNew(ISSUE_RUN)
      const client = yield* connect(env.url, token)

      const result = yield* Effect.promise(() => client.callTool({ name: 'fail' }))

      assert.deepStrictEqual(result.content, [{ type: 'text', text: 'Nothing to do.' }])
      assert.isTrue(result.isError)
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a request without a token with 401', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const response = yield* post(env.url, {})
      assert.strictEqual(response.status, 401)
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a revoked token with 401', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const { token, hash } = yield* env.grantNew(ISSUE_RUN)
      yield* env.registry.revoke(hash)

      const response = yield* post(env.url, { authorization: `Bearer ${token}` })

      assert.strictEqual(response.status, 401)
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a valid token sent with an Origin header with 403', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const { token } = yield* env.grantNew(ISSUE_RUN)

      const response = yield* post(env.url, {
        authorization: `Bearer ${token}`,
        origin: 'http://evil.example'
      })

      assert.strictEqual(response.status, 403)
    }).pipe(Effect.scoped)
  )

  it.effect('accepts a valid token without an Origin header', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const { token } = yield* env.grantNew(ISSUE_RUN)

      const response = yield* post(env.url, { authorization: `Bearer ${token}` })

      assert.strictEqual(response.status, 200)
    }).pipe(Effect.scoped)
  )

  it.effect('refuses another token on a session the first token opened with 403', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const first = yield* env.grantNew(ISSUE_RUN)
      const second = yield* env.grantNew(OTHER_RUN)
      const opened = yield* post(env.url, { authorization: `Bearer ${first.token}` })
      const sessionId = opened.headers.get('mcp-session-id')
      assert.isNotNull(sessionId)

      const response = yield* post(env.url, {
        authorization: `Bearer ${second.token}`,
        'mcp-session-id': sessionId ?? ''
      })

      assert.strictEqual(response.status, 403)
    }).pipe(Effect.scoped)
  )

  it.effect('tells a connected client the tool list changed when a tool is registered', () =>
    Effect.gen(function* () {
      const env = yield* serve
      const { token } = yield* env.grantNew(ISSUE_RUN)
      const client = yield* connect(env.url, token)
      const changed = yield* Deferred.make<void>()
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        Deferred.doneUnsafe(changed, Effect.void)
      })
      yield* Effect.promise(() => client.listTools())

      yield* env.registry.register(echoTool([]), { when: isIssueRun })

      yield* Deferred.await(changed).pipe(Effect.timeout('5 seconds'))
      const listed = yield* Effect.promise(() => client.listTools())
      assert.deepStrictEqual(
        listed.tools.map((tool) => tool.name),
        ['echo']
      )
    }).pipe(Effect.scoped)
  )

  it.effect('serves the same tools over the HTTP+SSE transport', () =>
    Effect.gen(function* () {
      const env = yield* serve
      yield* env.registry.register(echoTool([]), { when: isIssueRun })
      const { token } = yield* env.grantNew(ISSUE_RUN)
      const sseUrl = new URL(`http://${MCP_HOST}:${env.url.port}/sse`)
      const client = yield* Effect.acquireRelease(
        Effect.promise(async () => {
          const created = new Client({ name: 'test', version: '1' })
          const headers = { Authorization: `Bearer ${token}` }
          await created.connect(
            new SSEClientTransport(sseUrl, {
              requestInit: { headers },
              eventSourceInit: {
                fetch: (input, init) =>
                  // @effect-diagnostics-next-line globalFetch:off -- the SSE client transport takes a fetch function.
                  fetch(input, { ...init, headers: { ...init?.headers, ...headers } })
              }
            })
          )
          return created
        }),
        (created) => Effect.promise(() => created.close())
      )

      const listed = yield* Effect.promise(() => client.listTools())

      assert.deepStrictEqual(
        listed.tools.map((tool) => tool.name),
        ['echo']
      )
    }).pipe(Effect.scoped)
  )
})

const approvalTool = (approvals: Approvals): DiaTool =>
  diaTool({
    name: 'ask',
    description: 'Ask the user to approve a change.',
    input: Schema.Struct({}),
    run: (_, scope) =>
      approvals
        .request(scope, { title: 'Change it', before: 'a', after: 'b' })
        .pipe(Effect.map((answer) => toolText(answer)))
  })

const servingApprovals = Effect.gen(function* () {
  const env = yield* serve
  const approvals = yield* makeApprovals.pipe(Effect.provide(NodeCrypto.layer))
  yield* env.registry.register(approvalTool(approvals), { when: () => true })
  const { token } = yield* env.grantNew(ISSUE_RUN)
  return { approvals, client: yield* connect(env.url, token) }
})

const pendingIds = (approvals: Approvals, count: number) =>
  approvals.pending.pipe(
    Stream.filter((list) => list.length === count),
    Stream.runHead,
    Effect.map((found) => Option.getOrThrow(found).map((one) => one.id))
  )

describe('a tool that asks for approval over HTTP', () => {
  for (const answer of ['approved', 'declined'] as const) {
    it.effect(`returns ${answer} to the agent after the user answers ${answer}`, () =>
      Effect.gen(function* () {
        const { approvals, client } = yield* servingApprovals
        const call = yield* Effect.forkChild(
          Effect.promise(() => client.callTool({ name: 'ask', arguments: {} }))
        )
        const [id] = yield* pendingIds(approvals, 1)

        yield* approvals.answer(id as string, answer)

        const result = yield* Fiber.join(call)
        assert.deepStrictEqual(result.content, [{ type: 'text', text: answer }])
      }).pipe(Effect.scoped)
    )
  }

  it.effect('withdraws the request when the agent cancels the call', () =>
    Effect.gen(function* () {
      const { approvals, client } = yield* servingApprovals
      const controller = new AbortController()
      yield* Effect.forkChild(
        Effect.tryPromise(() =>
          client.callTool({ name: 'ask', arguments: {} }, CallToolResultSchema, {
            signal: controller.signal
          })
        ).pipe(Effect.ignore)
      )
      yield* pendingIds(approvals, 1)

      controller.abort('the agent stopped')

      assert.deepStrictEqual(yield* pendingIds(approvals, 0), [])
    }).pipe(Effect.scoped)
  )
})
