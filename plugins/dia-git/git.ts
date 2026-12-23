import {
  type Git,
  type GitAuthor,
  GitError,
  type GitFileChange,
  type GitRef,
  type GitStatusEntry,
  MergeConflict,
  Merged,
  RevertConflict,
  Reverted,
  TextMergeClean,
  TextMergeConflicted
} from '@dia/plugin'
import { Effect, FileSystem, Option, Path, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

/**
 * Replaces the password in every URL's user-info in `text`, and the whole user-info of an
 * `http(s)` URL that has no password, with `***`, so a token embedded in a remote URL is never
 * shown or logged.
 */
export const redactUrlCredentials = (text: string): string =>
  text
    .replace(/(\/\/[^/\s:@]*):[^/\s@]*@/g, '$1:***@')
    .replace(/(https?:\/\/)[^/\s:@]+@/gi, '$1***@')

const PORCELAIN_WORKTREE_PREFIX = 'worktree '

interface Output {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

interface RunOptions {
  readonly stdin?: Stream.Stream<Uint8Array>
  readonly env?: Record<string, string>
}

const splitNul = (output: string): ReadonlyArray<string> =>
  output.split('\0').filter((item) => item !== '')

const SNAPSHOT_IDENTITY = {
  GIT_AUTHOR_NAME: 'dia',
  GIT_AUTHOR_EMAIL: 'dia@localhost',
  GIT_COMMITTER_NAME: 'dia',
  GIT_COMMITTER_EMAIL: 'dia@localhost'
}

const SNAPSHOT_INDEX_CONFIG = ['-c', 'core.splitIndex=false', '-c', 'core.fsmonitor=false']

type PlainStatus = Exclude<GitFileChange['status'], 'renamed'>

type FileKind =
  | { readonly status: PlainStatus }
  | { readonly status: 'renamed'; readonly previousPath: string }

const statusLetter = (rawRecord: string): string => rawRecord.split(' ').at(-1)?.charAt(0) ?? ''

const plainStatusOf = (letter: string): PlainStatus => {
  if (letter === 'A') return 'added'
  if (letter === 'D') return 'deleted'
  return 'modified'
}

const parseRawNumstat = (output: string): ReadonlyArray<GitFileChange> => {
  const items = splitNul(output)
  let index = 0
  const next = () => items[index++] ?? ''
  const kinds = new Map<string, FileKind>()
  const files: Array<GitFileChange> = []
  while (index < items.length) {
    const item = next()
    if (item.startsWith(':')) {
      const letter = statusLetter(item)
      if (letter === 'R') {
        const previousPath = next()
        kinds.set(next(), { status: 'renamed', previousPath })
      } else {
        kinds.set(next(), { status: plainStatusOf(letter) })
      }
      continue
    }
    const [added = '', deleted = '', ...rest] = item.split('\t')
    const binary = added === '-'
    let path = rest.join('\t')
    if (path === '') {
      next()
      path = next()
    }
    files.push({
      path,
      ...(kinds.get(path) ?? { status: 'modified' }),
      added: binary ? 0 : Number(added),
      deleted: binary ? 0 : Number(deleted),
      binary
    })
  }
  return files
}

const subcommand = (args: ReadonlyArray<string>): string | undefined => {
  let index = 0
  while (args[index] === '-c') index += 2
  return args[index]
}

/**
 * Builds a {@link Git} that runs the `git` CLI through the platform `ChildProcessSpawner`, with
 * `GIT_TERMINAL_PROMPT=0` added to the inherited environment. Run it with the Node platform
 * services provided: `dia-git` does so to provide `GitKey`, and code that runs before `dia-git`
 * loads (a data migration's `before` step, a path-move handler) builds its own.
 */
export const makeGit = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const run = (
    cwd: string,
    args: ReadonlyArray<string>,
    { stdin, env }: RunOptions = {}
  ): Effect.Effect<Output> =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make('git', [...args], {
            cwd,
            env: { ...env, GIT_TERMINAL_PROMPT: '0' },
            extendEnv: true,
            ...(stdin === undefined ? {} : { stdin })
          })
        )
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
            handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
            handle.exitCode
          ],
          { concurrency: 'unbounded' }
        )
        return { exitCode: Number(exitCode), stdout, stderr } satisfies Output
      })
    ).pipe(
      Effect.catch((error) =>
        Effect.succeed<Output>({ exitCode: -1, stdout: '', stderr: String(error) })
      ),
      Effect.tap((output) =>
        Effect.logDebug('Ran git', { cwd, command: subcommand(args), exitCode: output.exitCode })
      )
    )

  const failure = (cwd: string, args: ReadonlyArray<string>, output: Output) =>
    new GitError({
      cwd,
      args: args.map(redactUrlCredentials),
      exitCode: output.exitCode,
      stderr: redactUrlCredentials(output.stderr)
    })

  const runOk = Effect.fnUntraced(function* (
    cwd: string,
    args: ReadonlyArray<string>,
    options?: RunOptions
  ) {
    const output = yield* run(cwd, args, options)
    if (output.exitCode !== 0) return yield* failure(cwd, args, output)
    return output.stdout
  })

  const runOptional = Effect.fnUntraced(function* (
    cwd: string,
    args: ReadonlyArray<string>,
    noneCode: number
  ) {
    const output = yield* run(cwd, args)
    if (output.exitCode === noneCode) return Option.none<string>()
    if (output.exitCode !== 0) return yield* failure(cwd, args, output)
    return Option.some(output.stdout.trim())
  })

  const resolveCommit = (cwd: string, rev: string) =>
    runOptional(cwd, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], 1)

  const status = (cwd: string) =>
    runOk(cwd, ['status', '--porcelain=v1', '-z']).pipe(
      Effect.map((output) => {
        const fields = splitNul(output)
        const entries: Array<GitStatusEntry> = []
        for (let index = 0; index < fields.length; index++) {
          const field = fields[index] ?? ''
          const code = field.slice(0, 2)
          entries.push({ code, path: field.slice(3) })
          if (code.includes('R') || code.includes('C')) index++
        }
        return entries
      })
    )

  const ignoredMatching = Effect.fnUntraced(function* (repo: string, patternsFile: string) {
    const candidates = yield* runOk(repo, [
      'ls-files',
      '-z',
      '--others',
      '--ignored',
      `--exclude-from=${patternsFile}`
    ])
    if (candidates === '') return []
    const checkArgs = ['check-ignore', '-z', '--stdin']
    const output = yield* run(repo, checkArgs, {
      stdin: Stream.encodeText(Stream.make(candidates))
    })
    if (output.exitCode === 1) return []
    if (output.exitCode !== 0) return yield* failure(repo, checkArgs, output)
    return splitNul(output.stdout)
  })

  const setRemoteUrl = Effect.fnUntraced(function* (cwd: string, remote: string, url: string) {
    const existing = yield* runOptional(cwd, ['remote', 'get-url', remote], 2)
    yield* runOk(cwd, ['remote', Option.isNone(existing) ? 'add' : 'set-url', remote, url])
  })

  const fileFailure = (cwd: string, args: ReadonlyArray<string>, error: unknown) =>
    new GitError({ cwd, args, exitCode: -1, stderr: String(error) })

  const copyIndex = Effect.fnUntraced(function* (cwd: string, target: string) {
    const args = ['rev-parse', '--path-format=absolute', '--git-path', 'index']
    const source = (yield* runOk(cwd, args)).trim()
    yield* fs
      .copyFile(source, target)
      .pipe(
        Effect.catchTag('PlatformError', (error) =>
          error.reason._tag === 'NotFound'
            ? Effect.void
            : Effect.fail(fileFailure(cwd, args, error))
        )
      )
  })

  const snapshot = (cwd: string, refs: ReadonlyArray<string>, message: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* fs
          .makeTempDirectoryScoped({ prefix: 'dia-snapshot-' })
          .pipe(Effect.mapError((error) => fileFailure(cwd, ['snapshot'], error)))
        const index = path.join(directory, 'index')
        yield* copyIndex(cwd, index)
        const withIndex = (args: ReadonlyArray<string>) =>
          runOk(cwd, args, { env: { ...SNAPSHOT_IDENTITY, GIT_INDEX_FILE: index } })
        yield* withIndex([...SNAPSHOT_INDEX_CONFIG, 'add', '-A'])
        const tree = (yield* withIndex([...SNAPSHOT_INDEX_CONFIG, 'write-tree'])).trim()
        const commit = (yield* withIndex(['commit-tree', tree, '-m', message])).trim()
        yield* Effect.forEach(refs, (ref) => runOk(cwd, ['update-ref', ref, commit]), {
          discard: true
        })
        return commit
      })
    )

  const MERGE_NAMES = ['ours', 'base', 'theirs'] as const
  const MERGE_FILE_ARGS = [
    'merge-file',
    '-p',
    ...MERGE_NAMES.flatMap((name) => ['-L', name]),
    ...MERGE_NAMES
  ]

  const mergeText = (texts: {
    readonly ours: string
    readonly base: string
    readonly theirs: string
  }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* Effect.gen(function* () {
          const created = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-merge-' })
          yield* Effect.forEach(
            MERGE_NAMES,
            (name) => fs.writeFileString(path.join(created, name), texts[name]),
            { discard: true }
          )
          return created
        }).pipe(Effect.mapError((error) => fileFailure('', MERGE_FILE_ARGS, error)))
        const output = yield* run(directory, MERGE_FILE_ARGS)
        if (output.exitCode === 0) return TextMergeClean.make({ text: output.stdout })
        if (output.exitCode >= 1 && output.exitCode <= 127) {
          return TextMergeConflicted.make({ text: output.stdout, conflicts: output.exitCode })
        }
        return yield* failure(directory, MERGE_FILE_ARGS, output)
      })
    ).pipe(Effect.tap((merge) => Effect.logDebug('Merged three texts', { outcome: merge._tag })))

  const fileAt = Effect.fnUntraced(function* (cwd: string, rev: string, file: string) {
    const commit = yield* resolveCommit(cwd, rev)
    if (Option.isNone(commit)) {
      return yield* new GitError({
        cwd,
        args: ['rev-parse', '--verify', rev],
        exitCode: 1,
        stderr: `${rev} names no commit`
      })
    }
    const blob = yield* runOptional(
      cwd,
      ['rev-parse', '--verify', '--quiet', `${commit.value}:${file}`],
      1
    )
    if (Option.isNone(blob)) {
      yield* Effect.logDebug('A commit holds no such file', { cwd, rev, file })
      return Option.none<string>()
    }
    return Option.some(yield* runOk(cwd, ['cat-file', 'blob', blob.value]))
  })

  const identity = (author: GitAuthor) => [
    '-c',
    `user.name=${author.name}`,
    '-c',
    `user.email=${author.email}`,
    '-c',
    'commit.gpgsign=false'
  ]

  const conflictMessage = (output: Output) => `${output.stdout}${output.stderr}`.trim()

  const abortOnConflict = Effect.fnUntraced(function* (
    cwd: string,
    args: ReadonlyArray<string>,
    output: Output,
    operation: 'revert' | 'merge'
  ) {
    const aborted = yield* run(cwd, [operation, '--abort'])
    if (aborted.exitCode !== 0) return yield* failure(cwd, args, output)
    yield* Effect.logInfo(`Aborted a ${operation} that stopped at a conflict`, { cwd })
    return conflictMessage(output)
  })

  const head = (cwd: string) =>
    runOk(cwd, ['rev-parse', 'HEAD']).pipe(Effect.map((output) => output.trim()))

  const commitArgs = ({
    message,
    author
  }: {
    readonly message: string
    readonly author: GitAuthor
  }) => [...identity(author), 'commit', '--no-verify', '-m', message]

  const remoteHead = (cwd: string, remote: string) =>
    runOptional(cwd, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`], 1)

  const configValue = (cwd: string, key: string) => runOptional(cwd, ['config', '--get', key], 1)

  const followRemoteHeadSetting = Effect.fnUntraced(function* (cwd: string, remote: string) {
    const remoteSetting = yield* configValue(cwd, `remote.${remote}.followRemoteHEAD`)
    if (Option.isSome(remoteSetting)) return remoteSetting
    return yield* configValue(cwd, 'fetch.followRemoteHEAD')
  })

  const createMissingRemoteHead = Effect.fnUntraced(function* (cwd: string, remote: string) {
    if (Option.isSome(yield* remoteHead(cwd, remote))) return
    const setting = yield* followRemoteHeadSetting(cwd, remote)
    if (Option.contains(setting, 'never')) {
      yield* Effect.logDebug('Left the remote HEAD ref unset, as followRemoteHEAD is never', {
        cwd,
        remote
      })
      return
    }
    const args = ['remote', 'set-head', remote, '--auto']
    const output = yield* run(cwd, args)
    if (output.exitCode === 1) {
      yield* Effect.logDebug('Git could not choose a remote HEAD', {
        cwd,
        remote,
        stderr: redactUrlCredentials(output.stderr.trim())
      })
      return
    }
    if (output.exitCode !== 0) return yield* failure(cwd, args, output)
    yield* Effect.logInfo('Created the remote HEAD ref', { cwd, remote })
  })

  const git: Git = {
    init: (cwd) => runOk(cwd, ['init']).pipe(Effect.asVoid),
    commitAll: Effect.fnUntraced(function* (cwd, commit) {
      yield* runOk(cwd, ['add', '-A'])
      yield* runOk(cwd, commitArgs(commit))
    }),
    commitPaths: Effect.fnUntraced(function* (cwd, paths, commit) {
      yield* runOk(cwd, ['add', '--', ...paths])
      yield* runOk(cwd, [...commitArgs(commit), '--only', '--', ...paths])
    }),
    resolveCommit,
    branchExists: (repo, branch) =>
      runOptional(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], 1).pipe(
        Effect.map(Option.isSome)
      ),
    currentBranch: (cwd) => runOptional(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 1),
    status,
    diff: (cwd, options) =>
      runOk(cwd, [
        '-c',
        'core.quotePath=false',
        'diff',
        '--no-color',
        '--no-ext-diff',
        ...(options?.renames === true ? ['--find-renames'] : []),
        ...(options?.revisions ?? []),
        '--',
        ...(options?.paths ?? [])
      ]),
    log: (cwd, options) => runOk(cwd, ['-c', 'core.quotePath=false', 'log', ...options]),
    listFiles: (cwd) =>
      runOk(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).pipe(
        Effect.map(splitNul)
      ),
    ignoredMatching,
    remoteUrl: (cwd, remote) => runOptional(cwd, ['remote', 'get-url', remote], 2),
    setRemoteUrl,
    fetch: (cwd, remote) => runOk(cwd, ['fetch', '--prune', remote]).pipe(Effect.asVoid),
    push: (cwd, remote, refspec) => runOk(cwd, ['push', remote, refspec]).pipe(Effect.asVoid),
    addWorktree: (repo, path, branch, { createBranch, startPoint }) =>
      runOk(
        repo,
        createBranch
          ? [
              'worktree',
              'add',
              path,
              '-b',
              branch,
              ...(startPoint === undefined ? [] : [startPoint])
            ]
          : ['worktree', 'add', path, branch]
      ).pipe(Effect.asVoid),
    remoteHead,
    createMissingRemoteHead,
    switchBranch: (cwd, branch) => runOk(cwd, ['switch', branch]).pipe(Effect.asVoid),
    removeWorktree: (repo, path, { force }) =>
      runOk(repo, [
        '-c',
        'core.fsmonitor=false',
        'worktree',
        'remove',
        ...(force ? ['--force'] : []),
        path
      ]).pipe(Effect.asVoid),
    pruneWorktrees: (repo) => runOk(repo, ['worktree', 'prune']).pipe(Effect.asVoid),
    checkout: Effect.fnUntraced(function* (cwd) {
      const output = yield* run(cwd, [
        'rev-parse',
        '--path-format=absolute',
        '--git-dir',
        '--git-common-dir'
      ])
      const [gitDirectory, commonDirectory] = output.stdout.trim().split('\n')
      if (output.exitCode !== 0 || commonDirectory === undefined) return Option.none()
      return Option.some({
        linked: gitDirectory !== commonDirectory,
        mainCheckout:
          path.basename(commonDirectory) === '.git'
            ? Option.some(path.dirname(commonDirectory))
            : Option.none()
      })
    }),
    listWorktrees: (repo) =>
      runOk(repo, ['worktree', 'list', '--porcelain']).pipe(
        Effect.map((output) =>
          output
            .split(/\r?\n/)
            .filter((line) => line.startsWith(PORCELAIN_WORKTREE_PREFIX))
            .map((line) => line.slice(PORCELAIN_WORKTREE_PREFIX.length))
        )
      ),
    repairWorktrees: (repo, paths) =>
      runOk(repo, ['worktree', 'repair', ...paths]).pipe(Effect.asVoid),
    stopFsmonitor: (cwd) => run(cwd, ['fsmonitor--daemon', 'stop']).pipe(Effect.asVoid),
    mergeBase: (cwd, a, b) => runOptional(cwd, ['merge-base', a, b], 1),
    snapshot,
    refs: (cwd, prefix) =>
      runOk(cwd, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(subject)', prefix]).pipe(
        Effect.map((output) =>
          output
            .split(/\r?\n/)
            .filter((line) => line !== '')
            .map((line): GitRef => {
              const [name = '', commit = '', subject = ''] = line.split('\0')
              return { name, commit, subject }
            })
        )
      ),
    deleteRefs: (cwd, refs) =>
      runOk(cwd, ['update-ref', '--stdin'], {
        stdin: Stream.fromIterable(refs.map((ref) => `delete ${ref}\n`)).pipe(Stream.encodeText)
      }).pipe(Effect.asVoid),
    changedFiles: (cwd, from, to, options) =>
      runOk(cwd, [
        'diff',
        '--raw',
        '--numstat',
        '-z',
        options?.renames === true ? '--find-renames' : '--no-renames',
        from,
        to
      ]).pipe(Effect.map(parseRawNumstat)),
    revert: Effect.fnUntraced(function* (cwd, commits, { message, author }) {
      const args = ['revert', '--no-commit', ...commits]
      const output = yield* run(cwd, args)
      if (output.exitCode !== 0) {
        return RevertConflict.make({
          message: yield* abortOnConflict(cwd, args, output, 'revert')
        })
      }
      yield* runOk(cwd, commitArgs({ message, author }))
      const commit = yield* head(cwd)
      yield* Effect.logInfo('Reverted commits', { cwd, commits, commit })
      return Reverted.make({ commit })
    }),
    merge: Effect.fnUntraced(function* (cwd, branch, { message, author }) {
      const args = [...identity(author), 'merge', '--no-ff', '--no-verify', '-m', message, branch]
      const output = yield* run(cwd, args)
      if (output.exitCode !== 0) {
        return MergeConflict.make({ message: yield* abortOnConflict(cwd, args, output, 'merge') })
      }
      const commit = yield* head(cwd)
      yield* Effect.logInfo('Merged a branch', { cwd, branch, commit })
      return Merged.make({ commit })
    }),
    fastForward: (cwd, rev) => runOk(cwd, ['merge', '--ff-only', rev]).pipe(Effect.asVoid),
    mergeText,
    fileAt
  }
  return git
})
