import { directoryKey, type HostPluginContext, type PluginSetup } from '@dia/plugin'
import { AgentEvents } from '@dia-plugin/dia-agent-adapters/session'
import { RunEventsKey } from '@dia-plugin/dia-run-events/run-events'
import { RunDeleted, RunsKey } from '@dia-plugin/dia-runs/runs'
import {
  TerminalOpenError,
  type Terminals,
  TerminalsKey
} from '@dia-plugin/dia-terminals/terminals'
import { isRunScope } from '@dia-plugin/dia-tools/tool'
import { ToolsKey } from '@dia-plugin/dia-tools/tools'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import { type Project, type ProjectId, userProjects } from '@dia-plugin/dia-workspace/workspace'
import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import * as NodeServices from '@effect/platform-node/NodeServices'
import {
  Config,
  Crypto,
  Effect,
  FileSystem,
  Option,
  Path,
  Ref,
  Schema,
  Stream,
  SubscriptionRef
} from 'effect'
import { SqlClient } from 'effect/sql'
import { makeBatchStore } from './batches'
import {
  FollowProjectScripts,
  FollowScriptBatch,
  MoveScript,
  type ProjectScripts,
  RemoveScript,
  RetrySetup,
  RunScriptInTerminal,
  SaveScript,
  SCRIPT_BATCH_KIND,
  type ScriptId,
  SendAnyway,
  StopScript,
  THREAD_SCRIPTS_PLUGIN
} from './calls'
import { makeLifecycle, type ThreadScriptsLifecycle } from './lifecycle'
import { threadScriptsMigrations } from './migrations'
import { makeScriptRunner } from './runner'
import { moveScript, removeScript, saveScript } from './script-edits'
import { makeScriptSettings } from './settings'
import { threadScriptTools } from './tools'

const isRunDeleted = Schema.is(RunDeleted)

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const crypto = yield* Crypto.Crypto
    const newId = crypto.randomUUIDv4().pipe(Effect.orDie)
    const settings = yield* makeScriptSettings(ctx.dataDir)
    const sql = yield* ctx.database(threadScriptsMigrations)
    const batches = yield* makeBatchStore.pipe(Effect.provideService(SqlClient.SqlClient, sql))
    const shell = yield* Config.String('SHELL').pipe(
      Config.option,
      Effect.orElseSucceed(() => Option.none<string>())
    )
    const runner = yield* makeScriptRunner(process.platform, Option.getOrUndefined(shell))

    const projects = yield* SubscriptionRef.make<ReadonlyArray<Project>>([])
    yield* ctx.whenProvided([WorkspaceKey], ({ workspace }) =>
      workspace.changes.pipe(
        Stream.runForEach((next) =>
          SubscriptionRef.set(
            projects,
            userProjects(next).map((entry) => entry.project)
          )
        ),
        Effect.forkScoped
      )
    )
    const projectOf = (directory: string) =>
      Effect.gen(function* () {
        const key = yield* directoryKey(directory)
        const current = yield* SubscriptionRef.get(projects)
        return Option.fromUndefinedOr(current.find((project) => project.directoryKey === key))
      }).pipe(Effect.provideService(Path.Path, path))

    const terminals = yield* Ref.make(Option.none<Terminals>())
    yield* ctx.whenProvided([TerminalsKey], ({ terminals: current }) =>
      Effect.acquireRelease(Ref.set(terminals, Option.some(current)), () =>
        Ref.set(terminals, Option.none())
      )
    )
    const openTerminal = (runId: string, command: string, env: Record<string, string>) =>
      Effect.gen(function* () {
        const current = yield* Ref.get(terminals)
        if (Option.isNone(current)) {
          return yield* new TerminalOpenError({ runId, message: 'Terminals are not available' })
        }
        const info = yield* current.value.open(runId, command, { env })
        return info.terminalId
      })
    const stopTerminal = (terminalId: string) =>
      Effect.flatMap(Ref.get(terminals), (current) =>
        Option.match(current, {
          onNone: () => Effect.void,
          onSome: (service) => service.stop(terminalId)
        })
      )

    const lifecycle = yield* SubscriptionRef.make(Option.none<ThreadScriptsLifecycle>())
    yield* ctx.whenProvided([RunsKey, RunEventsKey], ({ runs, runEvents }) =>
      Effect.gen(function* () {
        const current = yield* makeLifecycle({
          runs,
          projectOf,
          scriptsOf: settings.scriptsOf,
          batches,
          runner,
          addItem: (runId, itemId) =>
            runEvents
              .append(runId, [
                {
                  event: AgentEvents.PluginItemAdded.make({
                    itemId,
                    plugin: THREAD_SCRIPTS_PLUGIN,
                    kind: SCRIPT_BATCH_KIND
                  })
                }
              ])
              .pipe(
                Effect.catch((error) =>
                  Effect.logError('Could not add a script batch to a thread', {
                    runId,
                    itemId,
                    error: error.message
                  })
                )
              ),
          newId,
          pathExists: (directory) =>
            fs.exists(directory).pipe(
              Effect.catch((error) =>
                Effect.logWarning('Could not check a thread directory', {
                  directory,
                  error: error.message
                }).pipe(Effect.as(false))
              )
            ),
          openTerminal,
          stopTerminal
        })
        yield* runs.addLifecycleHook(current.hook)
        yield* Effect.acquireRelease(SubscriptionRef.set(lifecycle, Option.some(current)), () =>
          SubscriptionRef.set(lifecycle, Option.none())
        )
        yield* runs.changes.pipe(
          Stream.filter(isRunDeleted),
          Stream.runForEach((deleted) => batches.removeRun(deleted.runId)),
          Effect.forkScoped
        )
        yield* Effect.logInfo('Thread scripts follow run lifecycles', { plugin: ctx.name })
      })
    )

    yield* ctx.whenProvided([ToolsKey, RunsKey], ({ tools, runs }) =>
      Effect.forEach(
        threadScriptTools(
          { runs, projectOf, scriptsOf: settings.scriptsOf, save: settings.save, newId },
          tools
        ),
        (tool) => tools.register(tool, { when: isRunScope }),
        { discard: true }
      )
    )

    const withLifecycle = (
      operation: string,
      use: (current: ThreadScriptsLifecycle) => Effect.Effect<void>
    ) =>
      Effect.flatMap(SubscriptionRef.get(lifecycle), (current) =>
        Option.match(current, {
          onNone: () => Effect.logWarning('Thread scripts are not running', { operation }),
          onSome: use
        })
      )

    yield* ctx.serve(FollowProjectScripts, ({ projectId }) => settings.follow(projectId))
    const edit = (
      change: string,
      projectId: ProjectId,
      scriptId: ScriptId,
      apply: (scripts: ProjectScripts) => Option.Option<ProjectScripts>
    ) => settings.update(projectId, apply).pipe(Effect.annotateLogs({ change, scriptId }))
    yield* ctx.serve(MoveScript, ({ projectId, scriptId, by }) =>
      edit('MoveScript', projectId, scriptId, (scripts) => moveScript(scripts, scriptId, by))
    )
    yield* ctx.serve(RemoveScript, ({ projectId, scriptId }) =>
      edit('RemoveScript', projectId, scriptId, (scripts) => removeScript(scripts, scriptId))
    )
    yield* ctx.serve(SaveScript, ({ projectId, script }) =>
      edit('SaveScript', projectId, script.id, (scripts) =>
        Option.some(saveScript(scripts, script))
      )
    )
    yield* ctx.serve(FollowScriptBatch, ({ batchId }) =>
      SubscriptionRef.changes(lifecycle).pipe(
        Stream.switchMap(
          Option.match({ onNone: () => Stream.empty, onSome: (current) => current.follow(batchId) })
        )
      )
    )
    yield* ctx.serve(RetrySetup, ({ batchId }) =>
      withLifecycle('RetrySetup', (current) => current.retrySetup(batchId))
    )
    yield* ctx.serve(SendAnyway, ({ batchId }) =>
      withLifecycle('SendAnyway', (current) => current.sendAnyway(batchId))
    )
    yield* ctx.serve(StopScript, ({ batchId, scriptId }) =>
      withLifecycle('StopScript', (current) => current.stopScript(batchId, scriptId))
    )
    yield* ctx.serve(RunScriptInTerminal, ({ runId, scriptId }) =>
      Effect.flatMap(SubscriptionRef.get(lifecycle), (current) =>
        Option.match(current, {
          onNone: () =>
            Effect.fail(
              new TerminalOpenError({ runId, message: 'Thread scripts are not running' })
            ),
          onSome: (service) => service.runInTerminal(runId, scriptId)
        })
      )
    )
    yield* Effect.logInfo('Thread scripts served', { plugin: ctx.name })
  }).pipe(Effect.provide([NodeCrypto.layer, NodeServices.layer]))

export default setup
