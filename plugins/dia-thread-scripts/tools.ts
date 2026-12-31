import type { Runs } from '@dia-plugin/dia-runs/runs'
import { diaTool, type ToolScope, toolError, toolText } from '@dia-plugin/dia-tools/tool'
import type { Tools } from '@dia-plugin/dia-tools/tools'
import type { Project } from '@dia-plugin/dia-workspace/workspace'
import { Effect, Option, Schema } from 'effect'
import { type ProjectScripts, ScriptId, ScriptTrigger, ThreadScript } from './calls'

/** What the thread scripts tools read and change. */
export interface ScriptToolDeps {
  readonly runs: Pick<Runs, 'list'>
  /** The user project registered at `directory`, if any. */
  readonly projectOf: (directory: string) => Effect.Effect<Option.Option<Project>>
  readonly scriptsOf: (project: Project['projectId']) => Effect.Effect<ProjectScripts>
  readonly save: (project: Project['projectId'], scripts: ProjectScripts) => Effect.Effect<void>
  /** A new unique id. */
  readonly newId: Effect.Effect<string>
}

const ScriptInput = Schema.Struct({
  id: Schema.optionalKey(ScriptId).annotate({
    description: 'The id of an existing script to keep; omit it for a new script.'
  }),
  name: ThreadScript.fields.name.annotate({ description: 'A short name shown in the thread.' }),
  command: ThreadScript.fields.command.annotate({
    description: "The shell command, run in the thread's folder (PowerShell on Windows)."
  }),
  worktreeOnly: Schema.Boolean.annotate({
    description:
      "True to run it only in threads that work in a worktree, not the project's checkout."
  }),
  trigger: ScriptTrigger.annotate({
    description:
      'BlockingSetup {onFailure: Stop|Continue} holds queued messages until it ends; AsyncSetup runs alongside the agent; Teardown runs when the thread is archived or deleted; ManualOnly runs only from its Run button.'
  })
})

const SetInput = Schema.Struct({
  scripts: Schema.Array(ScriptInput).annotate({
    description:
      'Every thread script of the project, in the order they run. This replaces the list.'
  })
})

const json = (scripts: ProjectScripts) => JSON.stringify(scripts, null, 2)

const projectOfScope = (deps: ScriptToolDeps, scope: ToolScope) =>
  Effect.gen(function* () {
    const run = (yield* deps.runs.list).find((candidate) => candidate.runId === scope.runId)
    if (run === undefined) return Option.none<Project>()
    return yield* deps.projectOf(run.sourceDirectory)
  })

const NO_PROJECT = 'This thread is not in a registered project, so it has no thread scripts.'

const getTool = (deps: ScriptToolDeps) =>
  diaTool({
    name: 'get_thread_scripts',
    description:
      "Read the thread scripts of this thread's project as JSON: the commands dia runs when a thread's folder is created (setup), before it is archived or deleted (teardown), or from a Run button.",
    input: Schema.Struct({}),
    run: Effect.fn('ThreadScripts.get')(function* (_input, scope) {
      const project = yield* projectOfScope(deps, scope)
      if (Option.isNone(project)) return toolError(NO_PROJECT)
      return toolText(json(yield* deps.scriptsOf(project.value.projectId)))
    })
  })

const setTool = (deps: ScriptToolDeps, tools: Pick<Tools, 'requestApproval'>) =>
  diaTool({
    name: 'set_thread_scripts',
    description:
      "Replace the thread scripts of this thread's project. The user approves the change first. Read the current list with get_thread_scripts and keep each existing script's id.",
    input: SetInput,
    run: Effect.fn('ThreadScripts.set')(function* (input, scope) {
      const project = yield* projectOfScope(deps, scope)
      if (Option.isNone(project)) return toolError(NO_PROJECT)
      const { projectId, displayName } = project.value
      const before = yield* deps.scriptsOf(projectId)
      const after: ProjectScripts = yield* Effect.forEach(input.scripts, (script) =>
        Effect.map(
          script.id === undefined
            ? Effect.map(deps.newId, ScriptId.make)
            : Effect.succeed(script.id),
          (id): ThreadScript => ({ ...script, id })
        )
      )
      if (new Set(after.map((script) => script.id)).size !== after.length)
        return toolError('Each script needs its own id; two scripts in the list share one.')
      const answer = yield* tools.requestApproval(scope, {
        title: `Change ${displayName} thread scripts`,
        before: json(before),
        after: json(after)
      })
      yield* Effect.logInfo('Thread scripts change answered', { projectId, answer })
      if (answer !== 'approved')
        return toolText('The user declined the change; the scripts are unchanged.')
      yield* deps.save(projectId, after)
      return toolText(`Saved ${after.length} thread scripts for ${displayName}.`)
    })
  })

/** The `get_thread_scripts` and `set_thread_scripts` tools, for `Tools.register` with `isRunScope`. */
export const threadScriptTools = (deps: ScriptToolDeps, tools: Pick<Tools, 'requestApproval'>) =>
  [getTool(deps), setTool(deps, tools)] as const
