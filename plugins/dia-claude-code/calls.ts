import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** A value passed to the `claude` command line as one argument; it cannot be read as a flag. */
export const Argument = Schema.String.check(Schema.isPattern(/^[^-]/))

/** A plugin as `name@marketplace`. */
export const PluginId = Schema.String.check(Schema.isPattern(/^[^-@][^@]*@[^@]+$/))

/** A settings scope a user can write. */
export const Scope = Schema.Literals(['user', 'project', 'local'])
export type Scope = typeof Scope.Type

const directory = Schema.NonEmptyString

/** The user scope. */
export const UserTarget = Schema.TaggedStruct('UserTarget', {})

/** The `project` scope of the project at `directory`. */
export const ProjectTarget = Schema.TaggedStruct('ProjectTarget', { directory })

/** The `local` scope of the project at `directory`. */
export const LocalTarget = Schema.TaggedStruct('LocalTarget', { directory })

/** Where a change is written. */
export const Target = Schema.Union([UserTarget, ProjectTarget, LocalTarget])
export type Target = typeof Target.Type

/** The scope `target` writes. */
export const scopeOf = (target: Target): Scope => {
  switch (target._tag) {
    case 'UserTarget':
      return 'user'
    case 'ProjectTarget':
      return 'project'
    case 'LocalTarget':
      return 'local'
  }
}

/** The project directory `target` writes in; `undefined` for the user scope. */
export const directoryOf = (target: Target): string | undefined =>
  target._tag === 'UserTarget' ? undefined : target.directory

/** The target for `scope`; `undefined` for a project or local scope without a `directory`. */
export const targetFor = (scope: Scope, directory: string | undefined): Target | undefined => {
  if (scope === 'user') return UserTarget.make({})
  if (directory === undefined) return undefined
  return scope === 'project' ? ProjectTarget.make({ directory }) : LocalTarget.make({ directory })
}

/** Enable or disable at whichever scope currently decides the value, seen from `directory`. */
export const DecidingScope = Schema.TaggedStruct('DecidingScope', {
  directory: Schema.optional(directory)
})

/** Enable or disable at the `local` scope of the project at `directory`. */
export const OnlyMeInProject = Schema.TaggedStruct('OnlyMeInProject', { directory })

const acceptedCommand = Schema.optional(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)))

/** Adds the marketplace at `source` (a repository, URL or path). */
export const AddMarketplace = Schema.TaggedStruct('AddMarketplace', {
  source: Argument,
  target: Target
})

/** Fetches the latest catalog of the marketplace `name`. */
export const RefreshMarketplace = Schema.TaggedStruct('RefreshMarketplace', {
  name: Argument,
  directory: Schema.optional(directory)
})

/** Removes the marketplace `name` from every scope and uninstalls its plugins. */
export const RemoveMarketplace = Schema.TaggedStruct('RemoveMarketplace', {
  name: Argument,
  directory: Schema.optional(directory)
})

/** Installs a plugin. `acceptedCommand` is the `sha256` of a command the user approved. */
export const Install = Schema.TaggedStruct('Install', {
  plugin: PluginId,
  target: Target,
  acceptedCommand
})

/** Uninstalls a plugin from one scope, deleting its saved data with its last scope. */
export const Uninstall = Schema.TaggedStruct('Uninstall', { plugin: PluginId, target: Target })

/** Updates a plugin at one scope. `acceptedCommand` is the `sha256` of a command the user approved. */
export const Update = Schema.TaggedStruct('Update', {
  plugin: PluginId,
  target: Target,
  acceptedCommand
})

/** Enables or disables an installed plugin. */
export const SetEnabled = Schema.TaggedStruct('SetEnabled', {
  plugin: PluginId,
  enabled: Schema.Boolean,
  where: Schema.Union([DecidingScope, OnlyMeInProject])
})

/** One change to the user's Claude Code plugins or marketplaces. */
export const ClaudePluginChange = Schema.Union([
  AddMarketplace,
  RefreshMarketplace,
  RemoveMarketplace,
  Install,
  Uninstall,
  Update,
  SetEnabled
])
export type ClaudePluginChange = typeof ClaudePluginChange.Type

/**
 * The change was made, or was already in effect; `message` is Claude Code's description of it and
 * `scope`, when Claude Code names one, is the scope it wrote.
 */
export const Changed = Schema.TaggedStruct('Changed', {
  message: Schema.String,
  scope: Schema.optional(Scope)
})

/**
 * Nothing was changed: the marketplace installs this plugin by running `command` on this machine.
 * Repeat the change with `acceptedCommand: sha256` once the user approves it.
 */
export const CommandApprovalNeeded = Schema.TaggedStruct('CommandApprovalNeeded', {
  command: Schema.String,
  sha256: Schema.String
})

/** How a change ended when it did not fail. */
export const ChangeResult = Schema.Union([Changed, CommandApprovalNeeded])
export type ChangeResult = typeof ChangeResult.Type

/** One scope a plugin is installed at. `managed` installs cannot be changed. */
export const InstalledScope = Schema.Struct({
  scope: Schema.Literals(['user', 'project', 'local', 'managed']),
  version: Schema.String
})
export type InstalledScope = typeof InstalledScope.Type

/** A plugin installed where the requested directory can see it. */
export const InstalledPlugin = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  marketplace: Schema.String,
  enabled: Schema.Boolean,
  scopes: Schema.NonEmptyArray(InstalledScope),
  errors: Schema.Array(Schema.String)
})
export type InstalledPlugin = typeof InstalledPlugin.Type

/** A plugin a configured marketplace offers. */
export const AvailablePlugin = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  marketplace: Schema.String,
  description: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String)
})
export type AvailablePlugin = typeof AvailablePlugin.Type

/** A configured marketplace; `installedPlugins` lists its installed plugins across all projects. */
export const Marketplace = Schema.Struct({
  name: Schema.String,
  origin: Schema.String,
  installedPlugins: Schema.Array(Schema.String)
})
export type Marketplace = typeof Marketplace.Type

/** The user's installed plugins and marketplaces as seen from one directory. */
export const ClaudePluginInventory = Schema.Struct({
  installed: Schema.Array(InstalledPlugin),
  marketplaces: Schema.Array(Marketplace)
})
export type ClaudePluginInventory = typeof ClaudePluginInventory.Type

/** Claude Code could not be run or refused the request; `message` says why. */
export class ClaudePluginsFailed extends Schema.TaggedError<ClaudePluginsFailed>()(
  'ClaudePluginsFailed',
  { message: Schema.String }
) {}

/**
 * Reads the installed plugins and marketplaces seen from `directory`; without one, only `user` and
 * `managed` installs are listed.
 */
export const ReadClaudePlugins = Rpc.make('ReadClaudePlugins', {
  payload: { directory: Schema.optional(directory) },
  success: ClaudePluginInventory,
  error: ClaudePluginsFailed
})

/**
 * Lists every plugin the marketplaces seen from `directory` offer. It can take many seconds with
 * thousands of entries.
 */
export const ReadAvailableClaudePlugins = Rpc.make('ReadAvailableClaudePlugins', {
  payload: { directory: Schema.optional(directory) },
  success: Schema.Array(AvailablePlugin),
  error: ClaudePluginsFailed
})

/** Makes one change. Changes run one at a time, and a resent call is applied once. */
export const ChangeClaudePlugins = Rpc.make('ChangeClaudePlugins', {
  payload: { change: ClaudePluginChange },
  success: ChangeResult,
  error: ClaudePluginsFailed
})

/** An option whose saved value is never read back. */
export const SensitiveOption = Schema.TaggedStruct('Sensitive', {})

/** An option with its saved value, `''` when none is saved. */
export const PlainOption = Schema.TaggedStruct('Plain', { value: Schema.String })

/**
 * One configuration option a plugin declares. `kind` is Claude Code's name for the value type and
 * `choices`, when present, lists the only values it takes.
 */
export const OptionField = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  description: Schema.String,
  kind: Schema.String,
  required: Schema.Boolean,
  choices: Schema.optional(Schema.Array(Schema.String)),
  default: Schema.optional(Schema.String),
  configured: Schema.Boolean,
  secret: Schema.Union([SensitiveOption, PlainOption])
})
export type OptionField = typeof OptionField.Type

/** Lists the options of an installed plugin seen from `directory`; empty when it declares none. */
export const ReadClaudePluginOptions = Rpc.make('ReadClaudePluginOptions', {
  payload: { plugin: PluginId, directory: Schema.optional(directory) },
  success: Schema.Array(OptionField),
  error: ClaudePluginsFailed
})

/**
 * Saves values for the named options of an installed plugin; options left out keep their saved
 * values. Claude Code checks every value and saves none when one is refused.
 */
export const SaveClaudePluginOptions = Rpc.make('SaveClaudePluginOptions', {
  payload: {
    plugin: PluginId,
    directory: Schema.optional(directory),
    values: Schema.Record(Schema.String, Schema.RedactedFromValue(Schema.String))
  },
  success: Schema.Void,
  error: ClaudePluginsFailed
})

/**
 * How a reload of the running threads ended: how many sessions reloaded, how many did not, and how
 * many plugin errors the reloaded ones reported.
 */
export const SessionsReloaded = Schema.Struct({
  reloaded: Schema.Number,
  failed: Schema.Number,
  pluginErrors: Schema.Number
})
export type SessionsReloaded = typeof SessionsReloaded.Type

/**
 * Reloads plugins in every running Claude Code session opened since this plugin was last loaded.
 */
export const ReloadClaudeSessions = Rpc.make('ReloadClaudeSessions', {
  success: SessionsReloaded
})
