import * as NodePath from '@effect/platform-node/NodePath'
import { describe, expect, it } from '@effect/vitest'
import { Deferred, Effect, Fiber, Option, Redacted, Sink, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { TestClock } from 'effect/testing'
import { afterEach, vi } from 'vitest'
import type { ClaudePluginChange } from './calls'
import type { ClaudeInstall } from './claude-install'
import { CHANGE_TIMEOUT, makeClaudePlugins } from './claude-plugins'

const CLAUDE = 'C:\\bin\\claude.exe'
const DATA_DIR = '/data'
const SHA = 'a'.repeat(64)

const installAt = (resolved: Option.Option<string>): ClaudeInstall => ({
  resolve: Effect.succeed(resolved),
  override: Effect.succeed(Option.none()),
  setOverride: () => Effect.void
})

interface Reply {
  readonly stdout?: string
  readonly stderr?: string
  readonly exitCode?: number
  readonly after?: Effect.Effect<void>
}

const ok = (message = 'done') => ({
  stdout: `progress\n${JSON.stringify({ outcome: 'ok', message })}\n`
})

const failed = (extra: Record<string, unknown>) => ({
  stdout: `${JSON.stringify({ outcome: 'failed', ...extra })}\n`,
  exitCode: 1
})

const handleOf = ({ stdout = '', stderr = '', exitCode = 0, after = Effect.void }: Reply) => {
  const out = Stream.make(new TextEncoder().encode(stdout))
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: after.pipe(Effect.as(ChildProcessSpawner.ExitCode(exitCode))),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: out,
    stderr: Stream.make(new TextEncoder().encode(stderr)),
    all: out,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void)
  })
}

const setup = (reply: (args: ReadonlyArray<string>) => Reply, claude = Option.some(CLAUDE)) => {
  const runs: Array<ChildProcess.StandardCommand> = []
  const spawner = ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) return Effect.die('unexpected piped command')
    runs.push(command)
    return Effect.succeed(handleOf(reply(command.args)))
  })
  const plugins = makeClaudePlugins(installAt(claude), DATA_DIR).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.provide(NodePath.layer)
  )
  return { plugins, runs }
}

const changeWith = (change: ClaudePluginChange, reply: Reply = ok()) =>
  Effect.gen(function* () {
    const { plugins, runs } = setup(() => reply)
    const result = yield* (yield* plugins).change(change, 'call-1')
    return { result, runs }
  })

const installChange: ClaudePluginChange = {
  _tag: 'Install',
  plugin: 'fmt@acme',
  target: { _tag: 'UserTarget' }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('change', () => {
  const cases: ReadonlyArray<readonly [string, ClaudePluginChange, ReadonlyArray<string>, string]> =
    [
      [
        'adds a marketplace at project scope',
        {
          _tag: 'AddMarketplace',
          source: 'acme/tools',
          target: { _tag: 'ProjectTarget', directory: '/repo' }
        },
        ['marketplace', 'add', 'acme/tools', '--scope', 'project'],
        '/repo'
      ],
      [
        'refreshes a marketplace',
        { _tag: 'RefreshMarketplace', name: 'acme' },
        ['marketplace', 'update', 'acme'],
        DATA_DIR
      ],
      [
        'removes a marketplace',
        { _tag: 'RemoveMarketplace', name: 'acme' },
        ['marketplace', 'remove', 'acme'],
        DATA_DIR
      ],
      [
        'installs at local scope with the approved command',
        {
          _tag: 'Install',
          plugin: 'fmt@acme',
          target: { _tag: 'LocalTarget', directory: '/repo' },
          acceptedCommand: SHA
        },
        ['install', 'fmt@acme', '--scope', 'local', '--accept-command', SHA],
        '/repo'
      ],
      [
        'uninstalls at user scope',
        { _tag: 'Uninstall', plugin: 'fmt@acme', target: { _tag: 'UserTarget' } },
        ['uninstall', 'fmt@acme', '--scope', 'user'],
        DATA_DIR
      ],
      [
        'updates at user scope',
        { _tag: 'Update', plugin: 'fmt@acme', target: { _tag: 'UserTarget' } },
        ['update', 'fmt@acme', '--scope', 'user'],
        DATA_DIR
      ],
      [
        'enables at the deciding scope without naming one',
        {
          _tag: 'SetEnabled',
          plugin: 'fmt@acme',
          enabled: true,
          where: { _tag: 'DecidingScope', directory: '/repo' }
        },
        ['enable', 'fmt@acme'],
        '/repo'
      ],
      [
        'disables only for the user in a project',
        {
          _tag: 'SetEnabled',
          plugin: 'fmt@acme',
          enabled: false,
          where: { _tag: 'OnlyMeInProject', directory: '/repo' }
        },
        ['disable', 'fmt@acme', '--scope', 'local'],
        '/repo'
      ]
    ]

  it.effect.each(cases)('%s', ([, change, args, cwd]) =>
    Effect.gen(function* () {
      const { runs } = yield* changeWith(change)
      expect(runs.map((run) => [run.command, run.args, run.options.cwd])).toEqual([
        [CLAUDE, ['plugin', ...args, '--json'], cwd]
      ])
    })
  )

  it.effect('reports the message of the last output line', () =>
    Effect.gen(function* () {
      const { result } = yield* changeWith(installChange, ok('Installed fmt'))
      expect(result).toEqual({ _tag: 'Changed', message: 'Installed fmt', scope: 'user' })
    })
  )

  it.effect('reports the targeted scope when Claude Code names none', () =>
    Effect.gen(function* () {
      const { result } = yield* changeWith(installChange)
      expect(result).toEqual({ _tag: 'Changed', message: 'done', scope: 'user' })
    })
  )

  it.effect('reports which scope Claude Code wrote', () =>
    Effect.gen(function* () {
      const { result } = yield* changeWith(installChange, {
        stdout: JSON.stringify({ outcome: 'ok', message: 'done', scope: 'local' })
      })
      expect(result).toEqual({ _tag: 'Changed', message: 'done', scope: 'local' })
    })
  )

  it.effect('counts an already applied change as made', () =>
    Effect.gen(function* () {
      const { result } = yield* changeWith(
        installChange,
        failed({ message: 'already enabled', failureCode: 'already_in_goal_state' })
      )
      expect(result).toEqual({ _tag: 'Changed', message: 'already enabled', scope: 'user' })
    })
  )

  it.effect('asks for approval of a command the marketplace runs', () =>
    Effect.gen(function* () {
      const { result } = yield* changeWith(
        installChange,
        failed({
          message: 'has not been reviewed',
          failureCode: 'command_source_refused',
          shownCommand: { command: 'my-tool path', sha256: SHA, mode: 'copy' }
        })
      )
      expect(result).toEqual({
        _tag: 'CommandApprovalNeeded',
        command: 'my-tool path',
        sha256: SHA
      })
    })
  )

  it.effect('fails with the message Claude Code gave', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        changeWith(installChange, failed({ message: 'Plugin not found' }))
      )
      expect(error.message).toBe('Plugin not found')
    })
  )

  it.effect('fails with stderr when no result line was printed', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        changeWith(installChange, { stderr: 'unknown option --json\n', exitCode: 1 })
      )
      expect(error.message).toBe('unknown option --json')
    })
  )

  it.effect('fails when Claude Code is not installed', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => ok(), Option.none())
      const error = yield* Effect.flip((yield* plugins).change(installChange, 'call-1'))
      expect(error.message).toBe('Claude Code is not installed')
      expect(runs).toEqual([])
    })
  )

  it.effect('gives up after the change timeout', () =>
    Effect.gen(function* () {
      const { plugins } = setup(() => ({ after: Effect.never }))
      const running = yield* Effect.forkChild(
        Effect.flip((yield* plugins).change(installChange, 'call-1'))
      )
      yield* TestClock.adjust(CHANGE_TIMEOUT)
      const error = yield* Fiber.join(running)
      expect(error.message).toBe('Claude Code did not finish within 5m')
    })
  )

  it.effect('runs a .js install with node', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => ok(), Option.some('/npm/cli.js'))
      yield* (yield* plugins).change(installChange, 'call-1')
      expect([runs[0]?.command, runs[0]?.args.slice(0, 2)]).toEqual([
        'node',
        ['/npm/cli.js', 'plugin']
      ])
    })
  )

  it.effect('hides from the CLI that dia runs inside a Claude Code session', () =>
    Effect.gen(function* () {
      vi.stubEnv('CLAUDECODE', '1')
      vi.stubEnv('CLAUDE_CODE_CHILD_SESSION', '1')
      vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', 'cli')
      vi.stubEnv('KEPT', 'yes')
      const { runs } = yield* changeWith(installChange)
      const env = runs[0]?.options.env
      expect(env?.KEPT).toBe('yes')
      expect(Object.keys(env ?? {})).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^CLAUDECODE$|CHILD_SESSION|ENTRYPOINT/)])
      )
      expect(runs[0]?.options.extendEnv).toBe(false)
    })
  )

  it.effect('applies a resent call once and repeats its result', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => failed({ message: 'nope' }))
      const built = yield* plugins
      const first = yield* Effect.flip(built.change(installChange, 'call-1'))
      const resent = yield* Effect.flip(built.change(installChange, 'call-1'))
      expect([first.message, resent.message, runs.length]).toEqual(['nope', 'nope', 1])
    })
  )

  it.effect('runs one change at a time', () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const { plugins, runs } = setup(() => ({ ...ok(), after: Deferred.await(release) }))
      const built = yield* plugins
      const first = yield* Effect.forkChild(built.change(installChange, 'call-1'))
      const second = yield* Effect.forkChild(built.change(installChange, 'call-2'))
      yield* TestClock.adjust(1)
      expect(runs.length).toBe(1)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(runs.length).toBe(2)
    })
  )
})

describe('read', () => {
  const entry = (id: string, scope: string, extra: Record<string, unknown> = {}) => ({
    id,
    scope,
    version: '1.0.0',
    enabled: true,
    ...extra
  })

  const installs = [
    entry('fmt@acme', 'user'),
    entry('fmt@acme', 'local', { projectPath: '/repo/' }),
    entry('other@acme', 'project', { projectPath: '/elsewhere' }),
    entry('lint@acme', 'managed', { enabled: false, errors: ['broken manifest'] }),
    entry('built@builtin', 'user'),
    entry('temp@acme', 'session')
  ]

  const offered = {
    installed: [],
    available: [
      { pluginId: 'new@acme', name: 'new', marketplaceName: 'acme', description: 'A new one' }
    ]
  }

  const marketplaces = [
    { name: 'acme', source: 'github', repo: 'acme/tools', installLocation: '/cache/acme' },
    { name: 'empty', source: 'url', url: 'https://example.test/m.json', installLocation: '/c' }
  ]

  const reading = (directory: string | undefined) =>
    Effect.gen(function* () {
      const { plugins, runs } = setup((args) => ({
        stdout: JSON.stringify(args[1] === 'list' ? installs : marketplaces, null, 2)
      }))
      const inventory = yield* (yield* plugins).read(directory)
      return { inventory, runs }
    })

  it.effect('lists one row per plugin with the scopes the directory sees', () =>
    Effect.gen(function* () {
      const { inventory } = yield* reading('/repo')
      expect(inventory.installed).toEqual([
        {
          id: 'fmt@acme',
          name: 'fmt',
          marketplace: 'acme',
          enabled: true,
          scopes: [
            { scope: 'user', version: '1.0.0' },
            { scope: 'local', version: '1.0.0' }
          ],
          errors: []
        },
        {
          id: 'lint@acme',
          name: 'lint',
          marketplace: 'acme',
          enabled: false,
          scopes: [{ scope: 'managed', version: '1.0.0' }],
          errors: ['broken manifest']
        }
      ])
    })
  )

  it.effect('leaves out project installs when no directory is given', () =>
    Effect.gen(function* () {
      const { inventory, runs } = yield* reading(undefined)
      expect(inventory.installed[0]?.scopes).toEqual([{ scope: 'user', version: '1.0.0' }])
      expect(runs.map((run) => run.options.cwd)).toEqual([DATA_DIR, DATA_DIR])
    })
  )

  it.effect('lists each marketplace with its installs anywhere', () =>
    Effect.gen(function* () {
      const { inventory } = yield* reading('/repo')
      expect(inventory.marketplaces).toEqual([
        {
          name: 'acme',
          origin: 'acme/tools',
          installedPlugins: ['fmt@acme', 'other@acme', 'lint@acme', 'temp@acme']
        },
        { name: 'empty', origin: 'https://example.test/m.json', installedPlugins: [] }
      ])
    })
  )

  it.effect('lists the offered plugins with a separate command', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => ({ stdout: JSON.stringify(offered, null, 2) }))
      const available = yield* (yield* plugins).available('/repo')
      expect(available).toEqual([
        { id: 'new@acme', name: 'new', marketplace: 'acme', description: 'A new one' }
      ])
      expect(runs.map((run) => run.args)).toEqual([['plugin', 'list', '--available', '--json']])
    })
  )

  it.effect('fails when the output is not the expected JSON', () =>
    Effect.gen(function* () {
      const { plugins } = setup(() => ({ stdout: 'not json' }))
      const error = yield* Effect.flip((yield* plugins).read(undefined))
      expect(error.message).toBe('Claude Code printed output dia could not read')
    })
  )
})

const configured = (extra: Record<string, unknown> = {}) => ({
  stdout: JSON.stringify(
    {
      pluginId: 'tuned@acme',
      schema: {
        api_url: { type: 'string', title: 'API URL', description: 'Where to send', required: true },
        api_key: { type: 'string', title: 'API key', description: 'Secret', sensitive: true },
        retries: { type: 'number', title: 'Retries', default: 3 },
        verbose: { type: 'boolean' }
      },
      inputs: { api_url: 'https://example.test', api_key: '', retries: '', verbose: 'false' },
      choices: { verbose: ['true', 'false'] },
      configured: ['api_url', 'api_key'],
      unconfigured: ['retries', 'verbose'],
      ...extra
    },
    null,
    2
  )
})

const stdinText = (command: ChildProcess.StandardCommand) => {
  const { stdin } = command.options
  return Stream.isStream(stdin)
    ? Stream.mkString(Stream.decodeText(stdin))
    : Effect.die('the command was given no stdin')
}

describe('readOptions', () => {
  it.effect('describes each option and never carries a sensitive value', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => configured())
      const fields = yield* (yield* plugins).readOptions('tuned@acme', '/repo')

      expect(runs[0]?.args).toEqual(['plugin', 'configure', 'tuned@acme', '--json'])
      expect(runs[0]?.options.cwd).toBe('/repo')
      expect(fields).toEqual([
        {
          key: 'api_url',
          title: 'API URL',
          description: 'Where to send',
          kind: 'string',
          required: true,
          configured: true,
          secret: { _tag: 'Plain', value: 'https://example.test' }
        },
        {
          key: 'api_key',
          title: 'API key',
          description: 'Secret',
          kind: 'string',
          required: false,
          configured: true,
          secret: { _tag: 'Sensitive' }
        },
        {
          key: 'retries',
          title: 'Retries',
          description: '',
          kind: 'number',
          required: false,
          default: '3',
          configured: false,
          secret: { _tag: 'Plain', value: '' }
        },
        {
          key: 'verbose',
          title: 'verbose',
          description: '',
          kind: 'boolean',
          required: false,
          choices: ['true', 'false'],
          configured: false,
          secret: { _tag: 'Plain', value: 'false' }
        }
      ])
    })
  )

  it.effect('fails with what Claude Code printed for a plugin that is not installed', () =>
    Effect.gen(function* () {
      const { plugins } = setup(() => ({ stderr: 'No installed plugin\n', exitCode: 1 }))
      const error = yield* Effect.flip((yield* plugins).readOptions('nope@acme', undefined))

      expect(error.message).toBe('No installed plugin')
    })
  )
})

describe('saveOptions', () => {
  const values = { api_key: Redacted.make('sk-secret'), retries: Redacted.make('5') }

  it.effect('sends the values on stdin and keeps them off the command line', () =>
    Effect.gen(function* () {
      const { plugins, runs } = setup(() => ({ stdout: '{"saved":["api_key","retries"]}' }))
      yield* (yield* plugins).saveOptions('tuned@acme', undefined, values)
      const [command] = runs

      expect(command?.args).toEqual([
        'plugin',
        'configure',
        'tuned@acme',
        '--values-stdin',
        '--json'
      ])
      expect(JSON.stringify(command?.args)).not.toContain('sk-secret')
      expect(JSON.parse(yield* stdinText(command as ChildProcess.StandardCommand))).toEqual({
        api_key: 'sk-secret',
        retries: '5'
      })
    })
  )

  it.effect('fails with the refusal, with any sent value removed from it', () =>
    Effect.gen(function* () {
      const { plugins } = setup(() => ({
        stdout: JSON.stringify(
          { refused: { option: 'api_key', message: 'sk-secret is not a key' } },
          null,
          2
        ),
        stderr: 'Failed to save configuration: sk-secret is not a key\n',
        exitCode: 1
      }))
      const error = yield* Effect.flip(
        (yield* plugins).saveOptions('tuned@acme', undefined, values)
      )

      expect(error.message).toBe('<redacted> is not a key')
    })
  )

  it.effect('removes sent values from an error that is not a refusal', () =>
    Effect.gen(function* () {
      const { plugins } = setup(() => ({ stderr: 'could not write sk-secret', exitCode: 1 }))
      const error = yield* Effect.flip(
        (yield* plugins).saveOptions('tuned@acme', undefined, values)
      )

      expect(error.message).toBe('could not write <redacted>')
    })
  )
})
