import type { RunInfo } from '@dia-plugin/dia-runs/runs'
import type { ApprovalAnswer, ApprovalRequest } from '@dia-plugin/dia-tools/tools'
import { type Project, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option, Schema } from 'effect'
import { type ProjectScripts, ScriptId } from './calls'
import { threadScriptTools } from './tools'

const RUN_ID = '50000000-0000-4000-8000-000000000001'
const NEW_ID = '10000000-0000-4000-8000-000000000099'

const project: Project = {
  projectId: ProjectId.make('20000000-0000-4000-8000-000000000001'),
  directory: 'C:/projects/shop',
  directoryKey: 'c:/projects/shop',
  displayName: 'shop',
  isGitRepo: true
}

const run: RunInfo = {
  runId: RUN_ID,
  cwd: 'C:/trees/shop-1',
  sourceDirectory: project.directory,
  model: 'claude-sonnet-5',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default',
  sessionId: Option.none(),
  status: 'idle',
  live: true
}

const saved: ProjectScripts = [
  {
    id: ScriptId.make('10000000-0000-4000-8000-000000000001'),
    name: 'Install',
    command: 'pnpm install',
    worktreeOnly: true,
    trigger: { _tag: 'BlockingSetup', onFailure: 'Stop' }
  }
]

const harness = (answer: ApprovalAnswer) => {
  const stored = new Map<string, ProjectScripts>([[project.projectId, saved]])
  const requests: Array<ApprovalRequest> = []
  const [getTool, setTool] = threadScriptTools(
    {
      runs: { list: Effect.succeed([run]) },
      projectOf: (directory) =>
        Effect.succeed(directory === project.directory ? Option.some(project) : Option.none()),
      scriptsOf: (projectId) => Effect.succeed(stored.get(projectId) ?? []),
      save: (projectId, scripts) => Effect.sync(() => void stored.set(projectId, scripts)),
      newId: Effect.succeed(NEW_ID)
    },
    {
      requestApproval: (_scope, request) =>
        Effect.sync(() => {
          requests.push(request)
          return answer
        })
    }
  )
  return { getTool, setTool, stored, requests }
}

const scope = { runId: RUN_ID, labels: [], context: undefined }

const change = {
  scripts: [
    {
      id: saved[0]?.id,
      name: 'Install',
      command: 'pnpm install --frozen-lockfile',
      worktreeOnly: true,
      trigger: { _tag: 'BlockingSetup', onFailure: 'Stop' }
    },
    { name: 'Clean', command: 'pnpm clean', worktreeOnly: false, trigger: { _tag: 'Teardown' } }
  ]
}

const runSet = (t: ReturnType<typeof harness>) =>
  Effect.flatMap(Schema.decodeUnknownEffect(t.setTool.input)(change), (input) =>
    t.setTool.run(input, scope)
  )

describe('thread scripts tools', () => {
  it.effect('get_thread_scripts returns the project scripts as JSON', () =>
    Effect.gen(function* () {
      const t = harness('approved')

      const result = yield* t.getTool.run({}, scope)

      assert.deepStrictEqual(
        JSON.parse(result.content[0]?.type === 'text' ? result.content[0].text : ''),
        saved
      )
    })
  )

  it.effect('get_thread_scripts fails for a thread outside a registered project', () =>
    Effect.gen(function* () {
      const t = harness('approved')

      const result = yield* t.getTool.run({}, { ...scope, runId: 'another-run' })

      assert.isTrue(result.isError)
    })
  )

  it.effect('set_thread_scripts refuses a list where two scripts share an id, without asking', () =>
    Effect.gen(function* () {
      const t = harness('approved')
      const duplicated = {
        scripts: [change.scripts[0], { ...change.scripts[1], id: saved[0]?.id }]
      }

      const input = yield* Schema.decodeUnknownEffect(t.setTool.input)(duplicated)
      const result = yield* t.setTool.run(input, scope)

      assert.isTrue(result.isError)
      assert.lengthOf(t.requests, 0)
      assert.deepStrictEqual(t.stored.get(project.projectId), saved)
    })
  )

  it.effect('set_thread_scripts leaves the scripts unchanged when the user declines', () =>
    Effect.gen(function* () {
      const t = harness('declined')

      yield* runSet(t)

      assert.deepStrictEqual(t.stored.get(project.projectId), saved)
    })
  )

  it.effect('set_thread_scripts asks with the project name and both lists', () =>
    Effect.gen(function* () {
      const t = harness('declined')

      yield* runSet(t)

      const request = t.requests[0]
      assert.strictEqual(request?.title, 'Change shop thread scripts')
      assert.deepStrictEqual(JSON.parse(request?.before ?? ''), saved)
      assert.deepStrictEqual(
        JSON.parse(request?.after ?? '').map((script: { command: string }) => script.command),
        ['pnpm install --frozen-lockfile', 'pnpm clean']
      )
    })
  )

  it.effect(
    'set_thread_scripts saves the approved list, keeping given ids and adding new ones',
    () =>
      Effect.gen(function* () {
        const t = harness('approved')

        yield* runSet(t)

        assert.deepStrictEqual(
          t.stored.get(project.projectId)?.map((script) => script.id),
          [saved[0]?.id, NEW_ID]
        )
      })
  )
})
