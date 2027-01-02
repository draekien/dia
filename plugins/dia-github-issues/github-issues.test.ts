import { assert, describe, it } from '@effect/vitest'
import { Effect, Fiber, Layer, PlatformError, Sink, Stream } from 'effect'
import { ChildProcessSpawner } from 'effect/process'
import { TestClock } from 'effect/testing'
import { GH_TIMEOUT, makeGithubIssues } from './github-issues'

interface Script {
  readonly stdout?: string
  readonly stderr?: string
  readonly exitCode?: number
  readonly hangs?: boolean
}

interface Call {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly cwd: string | undefined
}

const bytes = (text: string) => Stream.make(new TextEncoder().encode(text))

const handleFor = (script: Script) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: (script.hangs ? Effect.never : Effect.void).pipe(
      Effect.as(ChildProcessSpawner.ExitCode(script.exitCode ?? 0))
    ),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: bytes(script.stdout ?? ''),
    stderr: bytes(script.stderr ?? ''),
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void)
  })

const missing = PlatformError.systemError({
  _tag: 'NotFound',
  module: 'ChildProcess',
  method: 'spawn'
})

const adapterWith = (respond: (call: Call) => Script | 'missing') => {
  const calls: Call[] = []
  const layer = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (command._tag !== 'StandardCommand') return Effect.fail(missing)
      const call = { command: command.command, args: command.args, cwd: command.options.cwd }
      calls.push(call)
      const answer = respond(call)
      return answer === 'missing' ? Effect.fail(missing) : Effect.succeed(handleFor(answer))
    })
  )
  return { calls, adapter: makeGithubIssues.pipe(Effect.provide(layer)) }
}

const REPO_URL = 'git@github.com:draekien/dia.git'

const LIST_JSON = JSON.stringify([
  {
    number: 7,
    title: 'Older',
    labels: [],
    createdAt: '2026-01-01T00:00:00Z'
  },
  {
    number: 412,
    title: 'Resume fails after a restart',
    labels: [{ id: 'L1', name: 'bug', description: '', color: 'd73a4a' }, { name: 'p1' }],
    createdAt: '2026-01-03T00:00:00Z'
  },
  {
    number: 30,
    title: 'Middle',
    labels: [],
    createdAt: '2026-01-02T00:00:00Z'
  }
])

const ISSUE_JSON = JSON.stringify({
  number: 412,
  title: 'Resume fails after a restart',
  labels: [{ name: 'bug' }],
  createdAt: '2026-01-03T00:00:00Z',
  url: 'https://github.com/draekien/dia/issues/412',
  author: { login: 'ada' },
  body: 'It does not resume.',
  comments: [
    { author: { login: 'bob' }, body: 'Same here', createdAt: '2026-01-03T01:00:00Z' },
    { author: null, body: 'Deleted user comment', createdAt: '2026-01-03T02:00:00Z' }
  ]
})

const github = (ghScript: Script | 'missing', remote = REPO_URL) =>
  adapterWith((call) => (call.command === 'git' ? { stdout: `${remote}\n` } : ghScript))

describe('GitHub issue adapter list', () => {
  it.effect('runs gh for the origin repository in the directory', () =>
    Effect.gen(function* () {
      const { adapter, calls } = github({ stdout: LIST_JSON })
      const issues = yield* adapter

      yield* issues.list('/work/dia')

      assert.deepStrictEqual(calls, [
        {
          command: 'git',
          args: ['-C', '/work/dia', 'remote', 'get-url', 'origin'],
          cwd: undefined
        },
        {
          command: 'gh',
          args: [
            'issue',
            'list',
            '--state',
            'open',
            '--limit',
            '100',
            '--json',
            'number,title,labels,createdAt',
            '-R',
            'draekien/dia'
          ],
          cwd: '/work/dia'
        }
      ])
    })
  )

  it.effect('lists issues newest first with the number as key and label names', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: LIST_JSON }).adapter

      const listing = yield* issues.list('/work/dia')

      assert.deepStrictEqual(listing, {
        _tag: 'Listed',
        issues: [
          {
            id: '412',
            key: '#412',
            title: 'Resume fails after a restart',
            labels: ['bug', 'p1'],
            createdAt: Date.UTC(2026, 0, 3)
          },
          { id: '30', key: '#30', title: 'Middle', labels: [], createdAt: Date.UTC(2026, 0, 2) },
          { id: '7', key: '#7', title: 'Older', labels: [], createdAt: Date.UTC(2026, 0, 1) }
        ]
      })
    })
  )

  it.effect('lists an empty repository as Listed with no issues', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: '[]' }).adapter

      assert.deepStrictEqual(yield* issues.list('/work/dia'), { _tag: 'Listed', issues: [] })
    })
  )

  it.effect('is NotApplicable for a host other than github.com', () =>
    Effect.gen(function* () {
      const { adapter, calls } = github({ stdout: '[]' }, 'git@git.acme.test:acme/tools.git')
      const issues = yield* adapter

      assert.deepStrictEqual(yield* issues.list('/work/tools'), { _tag: 'NotApplicable' })
      assert.deepStrictEqual(
        calls.map((call) => call.command),
        ['git']
      )
    })
  )

  it.effect('is NotApplicable when the directory has no origin remote', () =>
    Effect.gen(function* () {
      const { adapter } = adapterWith((call) =>
        call.command === 'git' ? { exitCode: 2, stderr: 'error: No such remote' } : { stdout: '[]' }
      )
      const issues = yield* adapter

      assert.deepStrictEqual(yield* issues.list('/work/none'), { _tag: 'NotApplicable' })
    })
  )

  it.effect('is NotApplicable when git is not installed', () =>
    Effect.gen(function* () {
      const { adapter } = adapterWith((call) =>
        call.command === 'git' ? 'missing' : { stdout: '[]' }
      )
      const issues = yield* adapter

      assert.deepStrictEqual(yield* issues.list('/work/none'), { _tag: 'NotApplicable' })
    })
  )

  it.effect('is Unavailable with a one-line message when gh is not installed', () =>
    Effect.gen(function* () {
      const issues = yield* github('missing').adapter

      assert.deepStrictEqual(yield* issues.list('/work/dia'), {
        _tag: 'Unavailable',
        message: 'GitHub CLI not found'
      })
    })
  )

  it.effect('is Unavailable with the sign-in instruction when gh exits with code 4', () =>
    Effect.gen(function* () {
      const issues = yield* github({ exitCode: 4, stderr: 'To get started with GitHub CLI' })
        .adapter

      assert.deepStrictEqual(yield* issues.list('/work/dia'), {
        _tag: 'Unavailable',
        message: 'Not signed in to GitHub. Run gh auth login'
      })
    })
  )

  it.effect('is Unavailable with the first stderr line for any other failure', () =>
    Effect.gen(function* () {
      const issues = yield* github({
        exitCode: 1,
        stderr: '\nGraphQL: Could not resolve to a Repository\nsecond line\n'
      }).adapter

      assert.deepStrictEqual(yield* issues.list('/work/dia'), {
        _tag: 'Unavailable',
        message: 'GraphQL: Could not resolve to a Repository'
      })
    })
  )

  it.effect('is Unavailable when gh prints output that is not the expected JSON', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: '{"not":"a list"}' }).adapter

      assert.deepStrictEqual(yield* issues.list('/work/dia'), {
        _tag: 'Unavailable',
        message: 'Unexpected GitHub CLI output'
      })
    })
  )

  it.effect('is Unavailable when gh runs past the timeout', () =>
    Effect.gen(function* () {
      const issues = yield* github({ hangs: true }).adapter
      const listing = yield* issues.list('/work/dia').pipe(Effect.forkChild)

      yield* TestClock.adjust(GH_TIMEOUT)

      assert.deepStrictEqual(yield* Fiber.join(listing), {
        _tag: 'Unavailable',
        message: 'GitHub CLI timed out'
      })
    })
  )
})

describe('GitHub issue adapter get', () => {
  it.effect('runs gh issue view for the id in the origin repository', () =>
    Effect.gen(function* () {
      const { adapter, calls } = github({ stdout: ISSUE_JSON })
      const issues = yield* adapter

      yield* issues.get('/work/dia', '412')

      assert.deepStrictEqual(calls[1], {
        command: 'gh',
        args: [
          'issue',
          'view',
          '412',
          '--json',
          'number,title,labels,createdAt,url,author,body,comments',
          '-R',
          'draekien/dia'
        ],
        cwd: '/work/dia'
      })
    })
  )

  it.effect('maps the issue with its comments and an unknown author for a deleted user', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: ISSUE_JSON }).adapter

      assert.deepStrictEqual(yield* issues.get('/work/dia', '412'), {
        _tag: 'AdapterFound',
        issue: {
          id: '412',
          key: '#412',
          title: 'Resume fails after a restart',
          labels: ['bug'],
          createdAt: Date.UTC(2026, 0, 3),
          url: 'https://github.com/draekien/dia/issues/412',
          author: 'ada',
          body: 'It does not resume.',
          comments: [
            { author: 'bob', body: 'Same here', at: Date.UTC(2026, 0, 3, 1) },
            { author: 'unknown', body: 'Deleted user comment', at: Date.UTC(2026, 0, 3, 2) }
          ]
        }
      })
    })
  )

  it.effect('uses an unknown author when the issue author is null', () =>
    Effect.gen(function* () {
      const ghost = JSON.stringify({ ...JSON.parse(ISSUE_JSON), author: null })
      const issues = yield* github({ stdout: ghost }).adapter

      const lookup = yield* issues.get('/work/dia', '412')

      assert.strictEqual(lookup._tag === 'AdapterFound' ? lookup.issue.author : '', 'unknown')
    })
  )

  it.effect('refuses an id that is not a number without running gh', () =>
    Effect.gen(function* () {
      const { adapter, calls } = github({ stdout: ISSUE_JSON })
      const issues = yield* adapter

      assert.deepStrictEqual(yield* issues.get('/work/dia', '--web'), {
        _tag: 'Unavailable',
        message: 'Invalid issue number'
      })
      assert.deepStrictEqual(calls, [])
    })
  )

  it.effect('is Unavailable for an issue gh cannot find', () =>
    Effect.gen(function* () {
      const issues = yield* github({
        exitCode: 1,
        stderr: 'GraphQL: Could not resolve to an issue or pull request with the number of 99999.'
      }).adapter

      assert.deepStrictEqual(yield* issues.get('/work/dia', '99999'), {
        _tag: 'Unavailable',
        message: 'GraphQL: Could not resolve to an issue or pull request with the number of 99999.'
      })
    })
  )

  it.effect('is Unavailable when the directory has no GitHub origin', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: ISSUE_JSON }, 'git@git.acme.test:acme/tools.git')
        .adapter

      assert.deepStrictEqual(yield* issues.get('/work/tools', '1'), {
        _tag: 'Unavailable',
        message: 'This project has no GitHub origin remote'
      })
    })
  )

  it.effect('is Unavailable when gh prints output that is not the expected JSON', () =>
    Effect.gen(function* () {
      const issues = yield* github({ stdout: '{}' }).adapter

      assert.deepStrictEqual(yield* issues.get('/work/dia', '1'), {
        _tag: 'Unavailable',
        message: 'Unexpected GitHub CLI output'
      })
    })
  )
})
