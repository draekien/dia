import type { PluginControl, PluginInfo } from '@dia/plugin'
import {
  type DiaTool,
  type DiaToolResult,
  diaTool,
  type ToolScope,
  toolError,
  toolText
} from '@dia-plugin/dia-tools/tool'
import { Effect, Schema } from 'effect'

/** What the plugin tools do to the Host's plugins; a plugin's `ctx.plugins` satisfies it. */
export type PluginOperations = Pick<PluginControl, 'reload' | 'setOverride' | 'clearOverride'>

const report = (info: PluginInfo): DiaToolResult => {
  const { status } = info
  switch (status._tag) {
    case 'Loaded':
      return status.reloadError === undefined
        ? toolText(`Plugin "${info.name}" is loaded.`)
        : toolError(
            `Plugin "${info.name}" kept running its previous version; the reload failed: ${status.reloadError}`
          )
    case 'Failed':
      return toolError(`Plugin "${info.name}" failed to load: ${status.message}`)
    case 'RestartRequired':
      return toolError(`Plugin "${info.name}" cannot reload until dia restarts: ${status.message}`)
    case 'Waiting':
      return toolError(
        `Plugin "${info.name}" is waiting for ${status.missing.join(', ')} to be provided.`
      )
    case 'Unloaded':
      return toolText(`Plugin "${info.name}" is not loaded.`)
    case 'Loading':
      return toolText(`Plugin "${info.name}" is still loading.`)
  }
}

const PluginName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/)).annotate({
  description: 'Name of the plugin: lowercase letters, digits and hyphens.'
})

const Directory = Schema.NonEmptyString.annotate({
  description: 'Absolute path of the folder holding the plugin source.'
})

/** Input of `plugin_reload` and `plugin_clear_override`. */
export const PluginNameInput = Schema.Struct({ name: PluginName })

/** Input of `plugin_override`. */
export const PluginOverrideInput = Schema.Struct({ name: PluginName, directory: Directory })

/**
 * The runs the plugin tools are made for: `plugin`, the name of the plugin running them, and
 * `turnEnded`, which completes when run `runId`'s current turn has ended.
 */
export interface PluginToolCaller {
  readonly plugin: string
  readonly turnEnded: (runId: string) => Effect.Effect<void>
}

/**
 * The three tools an agent uses to change which source a plugin loads from and to reload it:
 * `plugin_override` (set a source folder, then reload), `plugin_reload` and
 * `plugin_clear_override` (return to the bundled copy, then reload). A result with `isError` set
 * tells the agent the plugin did not end up loaded cleanly. A reload completes although it ends the
 * calling run's session. A reload of
 * `caller.plugin` from a run waits for `caller.turnEnded(runId)` and the tool returns at once, so
 * the turn that asked for it ends before the reload interrupts it. Register them once, for run
 * scopes only.
 */
export const makePluginTools = (
  plugins: PluginOperations,
  caller: PluginToolCaller
): ReadonlyArray<DiaTool> => {
  const reload = (name: string, scope: ToolScope): Effect.Effect<DiaToolResult> =>
    name === caller.plugin && scope.runId !== undefined
      ? caller
          .turnEnded(scope.runId)
          .pipe(
            Effect.andThen(Effect.logInfo('Reloading the plugin that ran the session', { name })),
            Effect.andThen(plugins.reload(name)),
            Effect.forkDetach,
            Effect.as(
              toolText(`Plugin "${name}" runs this session, so it reloads when this turn ends.`)
            )
          )
      : plugins.reload(name).pipe(Effect.map(report))
  return [
    diaTool({
      name: 'plugin_override',
      description:
        "Point a dia plugin at a source folder on disk and reload it, so the plugin runs that folder's code. The folder must hold a plugin.json and resolve to a package with type module.",
      input: PluginOverrideInput,
      run: Effect.fn('PluginTools.override')(function* (input, scope) {
        const result = yield* plugins.setOverride(input.name, input.directory)
        if (result._tag === 'Rejected') return toolError(`Override refused: ${result.message}`)
        return yield* reload(input.name, scope)
      })
    }),
    diaTool({
      name: 'plugin_reload',
      description:
        'Reload a dia plugin so it runs its current source. If the new version fails, the previous one keeps running and the failure is reported.',
      input: PluginNameInput,
      run: (input, scope) => reload(input.name, scope)
    }),
    diaTool({
      name: 'plugin_clear_override',
      description: 'Return a dia plugin to the copy that ships with dia and reload it.',
      input: PluginNameInput,
      run: Effect.fn('PluginTools.clearOverride')(function* (input, scope) {
        const result = yield* plugins.clearOverride(input.name)
        if (result._tag === 'Rejected') return toolError(`Clear refused: ${result.message}`)
        return yield* reload(input.name, scope)
      })
    })
  ]
}
