// @effect-diagnostics processEnv:off -- the CLI inherits this process's environment minus the variables that mark a Claude Code session.
import { directoryKey } from '@dia/plugin'
import {
  Deferred,
  Duration,
  Effect,
  type Exit,
  Option,
  Path,
  Redacted,
  Schema,
  Semaphore,
  Stream
} from 'effect'
import { ChildProcessSpawner } from 'effect/process'
import {
  type AvailablePlugin,
  Changed,
  type ChangeResult,
  type ClaudePluginChange,
  type ClaudePluginInventory,
  ClaudePluginsFailed,
  CommandApprovalNeeded,
  type InstalledPlugin,
  type InstalledScope,
  type OptionField,
  PlainOption,
  Scope,
  SensitiveOption,
  scopeOf,
  type Target
} from './calls'
import { type ClaudeInstall, claudeCommand, NOT_INSTALLED_REASON } from './claude-install'

/** Longest a listing may take. */
export const READ_TIMEOUT = Duration.seconds(60)

/** Longest a change may take. */
export const CHANGE_TIMEOUT = Duration.minutes(5)

const SESSION_MARKERS = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT'
])

const UNREADABLE = 'Claude Code printed output dia could not read'

const ListedInstall = Schema.Struct({
  id: Schema.String,
  scope: Schema.String,
  version: Schema.optional(Schema.String),
  enabled: Schema.Boolean,
  projectPath: Schema.optional(Schema.String),
  errors: Schema.optional(Schema.Array(Schema.String))
})
type ListedInstall = typeof ListedInstall.Type

const InstalledListing = Schema.fromJsonString(Schema.Array(ListedInstall))

const AvailableListing = Schema.fromJsonString(
  Schema.Struct({
    available: Schema.Array(
      Schema.Struct({
        pluginId: Schema.String,
        name: Schema.String,
        marketplaceName: Schema.String,
        description: Schema.optional(Schema.String),
        version: Schema.optional(Schema.String)
      })
    )
  })
)

const MarketplaceListing = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      source: Schema.String,
      repo: Schema.optional(Schema.String),
      url: Schema.optional(Schema.String),
      path: Schema.optional(Schema.String)
    })
  )
)

const ResultLine = Schema.fromJsonString(
  Schema.Struct({
    outcome: Schema.Literals(['ok', 'failed']),
    message: Schema.String,
    failureCode: Schema.optional(Schema.String),
    scope: Schema.optional(Schema.String),
    shownCommand: Schema.optional(Schema.Struct({ command: Schema.String, sha256: Schema.String }))
  })
)

const OptionValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean])

const ConfigureListing = Schema.fromJsonString(
  Schema.Struct({
    schema: Schema.Record(
      Schema.String,
      Schema.Struct({
        type: Schema.String,
        title: Schema.optional(Schema.String),
        description: Schema.optional(Schema.String),
        required: Schema.optional(Schema.Boolean),
        sensitive: Schema.optional(Schema.Boolean),
        default: Schema.optional(OptionValue)
      })
    ),
    inputs: Schema.Record(Schema.String, Schema.String),
    choices: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
    configured: Schema.Array(Schema.String)
  })
)

const Refusal = Schema.fromJsonString(
  Schema.Struct({ refused: Schema.Struct({ message: Schema.String }) })
)

const SHORTEST_REDACTED = 4

const optionFields = ({
  schema,
  inputs,
  choices,
  configured
}: typeof ConfigureListing.Type): ReadonlyArray<OptionField> =>
  Object.entries(schema).map(([key, option]) => {
    const offered = choices?.[key]
    return {
      key,
      title: option.title ?? key,
      description: option.description ?? '',
      kind: option.type,
      required: option.required ?? false,
      ...(offered === undefined ? {} : { choices: offered }),
      ...(option.default === undefined ? {} : { default: String(option.default) }),
      configured: configured.includes(key),
      secret: option.sensitive
        ? SensitiveOption.make({})
        : PlainOption.make({ value: inputs[key] ?? '' })
    }
  })

const redacting = (message: string, sent: ReadonlyArray<string>): string =>
  [...sent]
    .filter((value) => value.length >= SHORTEST_REDACTED)
    .sort((left, right) => right.length - left.length)
    .reduce((redacted, value) => redacted.replaceAll(value, '<redacted>'), message)

const encodeValues = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))
)

const writtenScope = Schema.decodeUnknownOption(Scope)

const marketplaceOf = (id: string): string => id.slice(id.lastIndexOf('@') + 1)

const nameOf = (id: string): string => id.slice(0, id.lastIndexOf('@'))

const visibleScope = (
  entry: ListedInstall,
  isHere: (projectPath: string) => boolean
): Option.Option<InstalledScope['scope']> => {
  if (entry.scope === 'user' || entry.scope === 'managed') return Option.some(entry.scope)
  if (entry.scope !== 'project' && entry.scope !== 'local') return Option.none()
  const here = entry.projectPath !== undefined && isHere(entry.projectPath)
  return here ? Option.some(entry.scope) : Option.none()
}

const installedRows = (
  entries: ReadonlyArray<ListedInstall>,
  isHere: (projectPath: string) => boolean
): ReadonlyArray<InstalledPlugin> => {
  const rows = new Map<string, InstalledPlugin>()
  for (const entry of entries) {
    const scope = visibleScope(entry, isHere)
    if (Option.isNone(scope)) continue
    const installed = { scope: scope.value, version: entry.version ?? 'unknown' }
    const row = rows.get(entry.id)
    rows.set(entry.id, {
      id: entry.id,
      name: nameOf(entry.id),
      marketplace: marketplaceOf(entry.id),
      enabled: entry.enabled,
      scopes: row === undefined ? [installed] : [...row.scopes, installed],
      errors: [...new Set([...(row?.errors ?? []), ...(entry.errors ?? [])])]
    })
  }
  return [...rows.values()]
}

const inventoryOf = (
  listed: typeof InstalledListing.Type,
  marketplaces: typeof MarketplaceListing.Type,
  isHere: (projectPath: string) => boolean
): ClaudePluginInventory => {
  const entries = listed.filter((entry) => marketplaceOf(entry.id) !== 'builtin')
  const ids = [...new Set(entries.map((entry) => entry.id))]
  return {
    installed: installedRows(entries, isHere),
    marketplaces: marketplaces.map(({ name, source, repo, url, path }) => ({
      name,
      origin: repo ?? url ?? path ?? source,
      installedPlugins: ids.filter((id) => marketplaceOf(id) === name)
    }))
  }
}

const directoryOf = (target: Target): string | undefined =>
  target._tag === 'UserTarget' ? undefined : target.directory

const scoped = (target: Target): ReadonlyArray<string> => ['--scope', scopeOf(target)]

const accepted = (sha256: string | undefined): ReadonlyArray<string> =>
  sha256 === undefined ? [] : ['--accept-command', sha256]

interface Invocation {
  readonly args: ReadonlyArray<string>
  readonly directory: string | undefined
}

const invocationOf = (change: ClaudePluginChange): Invocation => {
  switch (change._tag) {
    case 'AddMarketplace':
      return {
        args: ['marketplace', 'add', change.source, ...scoped(change.target)],
        directory: directoryOf(change.target)
      }
    case 'RefreshMarketplace':
      return { args: ['marketplace', 'update', change.name], directory: change.directory }
    case 'RemoveMarketplace':
      return { args: ['marketplace', 'remove', change.name], directory: change.directory }
    case 'Install':
    case 'Update':
      return {
        args: [
          change._tag === 'Install' ? 'install' : 'update',
          change.plugin,
          ...scoped(change.target),
          ...accepted(change.acceptedCommand)
        ],
        directory: directoryOf(change.target)
      }
    case 'Uninstall':
      return {
        args: ['uninstall', change.plugin, ...scoped(change.target)],
        directory: directoryOf(change.target)
      }
    case 'SetEnabled':
      return {
        args: [
          change.enabled ? 'enable' : 'disable',
          change.plugin,
          ...(change.where._tag === 'OnlyMeInProject' ? ['--scope', 'local'] : [])
        ],
        directory: change.where.directory
      }
  }
}

interface Output {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

const failureOf = ({ stdout, stderr, exitCode }: Output): ClaudePluginsFailed =>
  new ClaudePluginsFailed({
    message: stderr.trim() || stdout.trim() || `Claude Code exited with code ${exitCode}`
  })

const resultOf = Effect.fnUntraced(function* (
  output: Output,
  target: Scope | undefined
): Effect.fn.Return<ChangeResult, ClaudePluginsFailed> {
  const line = output.stdout.trim().split('\n').at(-1) ?? ''
  const result = yield* Schema.decodeUnknownEffect(ResultLine)(line).pipe(
    Effect.mapError(() => failureOf(output))
  )
  const { outcome, message, failureCode, shownCommand } = result
  const scope = Option.getOrUndefined(writtenScope(result.scope)) ?? target
  if (outcome === 'ok' || failureCode === 'already_in_goal_state') {
    return Changed.make({ message, ...(scope === undefined ? {} : { scope }) })
  }
  if (shownCommand !== undefined) return CommandApprovalNeeded.make(shownCommand)
  return yield* new ClaudePluginsFailed({ message })
})

/** The user's Claude Code plugins and marketplaces. Build it with {@link makeClaudePlugins}. */
export interface ClaudePlugins {
  /**
   * Lists the installed plugins and marketplaces seen from `directory`; without one, project and local
   * installs are left out.
   */
  readonly read: (
    directory: string | undefined
  ) => Effect.Effect<ClaudePluginInventory, ClaudePluginsFailed>
  /** Lists every plugin the marketplaces seen from `directory` offer. */
  readonly available: (
    directory: string | undefined
  ) => Effect.Effect<ReadonlyArray<AvailablePlugin>, ClaudePluginsFailed>
  /**
   * Makes `change`. Changes run one at a time. A second call with the same `callId` waits for and
   * returns the first one's result without changing anything again.
   */
  readonly change: (
    change: ClaudePluginChange,
    callId: string
  ) => Effect.Effect<ChangeResult, ClaudePluginsFailed>
  /** Lists the options the installed `plugin` declares, without any sensitive value. */
  readonly readOptions: (
    plugin: string,
    directory: string | undefined
  ) => Effect.Effect<ReadonlyArray<OptionField>, ClaudePluginsFailed>
  /**
   * Saves `values` for the installed `plugin`, after any running change. Options left out keep their
   * saved values. A failure's message has the sent values of four or more characters removed.
   */
  readonly saveOptions: (
    plugin: string,
    directory: string | undefined,
    values: Readonly<Record<string, Redacted.Redacted<string>>>
  ) => Effect.Effect<void, ClaudePluginsFailed>
}

/**
 * Builds the {@link ClaudePlugins} of `install`, which runs `claude plugin` in the directory a
 * request names, or in `dataDir` when it names none.
 */
export const makeClaudePlugins = Effect.fnUntraced(function* (
  install: ClaudeInstall,
  dataDir: string
): Effect.fn.Return<ClaudePlugins, never, ChildProcessSpawner.ChildProcessSpawner | Path.Path> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const path = yield* Path.Path
  const changing = yield* Semaphore.make(1)
  const changes = new Map<string, Deferred.Deferred<ChangeResult, ClaudePluginsFailed>>()

  const spawn = (
    path: string,
    args: ReadonlyArray<string>,
    cwd: string,
    input: string | undefined
  ) => {
    const options = {
      ...(input === undefined ? {} : { stdin: Stream.make(new TextEncoder().encode(input)) }),
      cwd,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !SESSION_MARKERS.has(name))
      ),
      extendEnv: false
    }
    return Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(claudeCommand(path, args, options))
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode
          ],
          { concurrency: 'unbounded' }
        )
        return { stdout, stderr, exitCode: Number(exitCode) }
      })
    )
  }

  const run = (
    command: ReadonlyArray<string>,
    directory: string | undefined,
    timeout: Duration.Duration,
    input?: string
  ): Effect.Effect<Output, ClaudePluginsFailed> =>
    Effect.gen(function* () {
      const executable = yield* install.resolve
      if (Option.isNone(executable)) {
        return yield* new ClaudePluginsFailed({ message: NOT_INSTALLED_REASON })
      }
      const args = ['plugin', ...command, '--json']
      const cwd = directory ?? dataDir
      const [elapsed, output] = yield* spawn(executable.value, args, cwd, input).pipe(
        Effect.timeout(timeout),
        Effect.catchTags({
          TimeoutError: () =>
            Effect.fail(
              new ClaudePluginsFailed({
                message: `Claude Code did not finish within ${Duration.format(timeout)}`
              })
            ),
          PlatformError: (error) => Effect.fail(new ClaudePluginsFailed({ message: error.message }))
        }),
        Effect.timed
      )
      yield* Effect.logInfo('Ran a claude plugin command', {
        args,
        cwd,
        exitCode: output.exitCode,
        duration: Duration.format(elapsed)
      })
      return output
    })

  const listing = <A>(
    command: ReadonlyArray<string>,
    directory: string | undefined,
    schema: Schema.Decoder<A>
  ): Effect.Effect<A, ClaudePluginsFailed> =>
    Effect.gen(function* () {
      const output = yield* run(command, directory, READ_TIMEOUT)
      if (output.exitCode !== 0) return yield* failureOf(output)
      return yield* Schema.decodeUnknownEffect(schema)(output.stdout).pipe(
        Effect.tapError((error) =>
          Effect.logWarning('Could not decode a claude plugin listing', {
            command,
            error: error.message
          })
        ),
        Effect.mapError(() => new ClaudePluginsFailed({ message: UNREADABLE }))
      )
    })

  const projectMatcher = (directory: string | undefined, paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      if (directory === undefined) return () => false
      const wanted = yield* directoryKey(directory)
      const keys = new Map<string, string>()
      for (const projectPath of new Set(paths)) {
        keys.set(projectPath, yield* directoryKey(projectPath))
      }
      return (projectPath: string) => keys.get(projectPath) === wanted
    }).pipe(Effect.provideService(Path.Path, path))

  const read = (directory: string | undefined) =>
    Effect.all(
      [
        listing(['list'], directory, InstalledListing),
        listing(['marketplace', 'list'], directory, MarketplaceListing)
      ],
      { concurrency: 2 }
    ).pipe(
      Effect.flatMap(([plugins, marketplaces]) =>
        projectMatcher(
          directory,
          plugins.flatMap((plugin) => plugin.projectPath ?? [])
        ).pipe(Effect.map((isHere) => inventoryOf(plugins, marketplaces, isHere)))
      )
    )

  const available = (directory: string | undefined) =>
    listing(['list', '--available'], directory, AvailableListing).pipe(
      Effect.map((listed) =>
        listed.available.map(({ pluginId, marketplaceName, ...plugin }) => ({
          ...plugin,
          id: pluginId,
          marketplace: marketplaceName
        }))
      )
    )

  const apply = (change: ClaudePluginChange) => {
    const { args, directory } = invocationOf(change)
    const target = 'target' in change ? scopeOf(change.target) : undefined
    return run(args, directory, CHANGE_TIMEOUT).pipe(
      Effect.flatMap((output) => resultOf(output, target)),
      changing.withPermits(1)
    )
  }

  const change = (request: ClaudePluginChange, callId: string) =>
    Effect.suspend(() => {
      const known = changes.get(callId)
      if (known !== undefined) return Deferred.await(known)
      const result = Deferred.makeUnsafe<ChangeResult, ClaudePluginsFailed>()
      changes.set(callId, result)
      return apply(request).pipe(
        Effect.onExit((exit: Exit.Exit<ChangeResult, ClaudePluginsFailed>) =>
          Deferred.done(result, exit)
        )
      )
    })

  const readOptions = (plugin: string, directory: string | undefined) =>
    listing(['configure', plugin], directory, ConfigureListing).pipe(Effect.map(optionFields))

  const saveOptions = (
    plugin: string,
    directory: string | undefined,
    values: Readonly<Record<string, Redacted.Redacted<string>>>
  ) =>
    Effect.gen(function* () {
      const sent = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, Redacted.value(value)])
      )
      const input = yield* Effect.orDie(encodeValues(sent))
      const output = yield* run(
        ['configure', plugin, '--values-stdin'],
        directory,
        CHANGE_TIMEOUT,
        input
      )
      if (output.exitCode === 0) return
      const message = Option.match(Schema.decodeUnknownOption(Refusal)(output.stdout), {
        onNone: () => failureOf(output).message,
        onSome: ({ refused }) => refused.message
      })
      return yield* new ClaudePluginsFailed({
        message: redacting(message, Object.values(sent))
      })
    }).pipe(changing.withPermits(1))

  return { read, available, change, readOptions, saveOptions }
})
