import { ServiceKey } from '@dia/plugin'
import {
  type Array as Arr,
  Data,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schema,
  Stream
} from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

/**
 * A git command that could not start (`exitCode` -1) or exited with a code its {@link Git}
 * operation does not accept. `args` and `stderr` hold no URL credentials. `message` names the
 * command, the exit code and the last line git printed to stderr.
 */
export class GitError extends Data.TaggedError('GitError')<{
  readonly cwd: string
  readonly args: ReadonlyArray<string>
  readonly exitCode: number
  readonly stderr: string
}> {
  override get message(): string {
    const lastLine = this.stderr.trim().split(/\r?\n/).at(-1)?.trim() ?? ''
    return `git ${this.args.join(' ')} exited with code ${this.exitCode}${lastLine === '' ? '' : `: ${lastLine}`}`
  }
}

/** One changed path in `git status`: `code` is the two-letter porcelain XY code (`??` untracked). */
export interface GitStatusEntry {
  readonly code: string
  readonly path: string
}

/** A ref, the commit it points at and that commit's subject line, as {@link Git.refs} lists it. */
export interface GitRef {
  readonly name: string
  readonly commit: string
  readonly subject: string
}

const fileChangeFields = {
  path: Schema.String,
  added: Schema.Int,
  deleted: Schema.Int,
  binary: Schema.Boolean
}

/**
 * A file that differs between two commits, as {@link Git.changedFiles} reports it: `status` says
 * whether the second commit added, modified, deleted or renamed it; `added` and `deleted` are line
 * counts, both 0 when `binary`. `path` is the file's path in the second commit, or in the first for
 * a deleted file. Only a `renamed` change has `previousPath`, the file's path in the first commit.
 */
export const GitFileChange = Schema.Union([
  Schema.Struct({
    ...fileChangeFields,
    status: Schema.Literals(['added', 'modified', 'deleted'])
  }),
  Schema.Struct({
    ...fileChangeFields,
    status: Schema.Literal('renamed'),
    previousPath: Schema.String
  })
])
/** A changed file; see {@link GitFileChange}. */
export type GitFileChange = typeof GitFileChange.Type

/** {@link Git.revert} made revert commit `commit`. */
export const Reverted = Schema.TaggedStruct('Reverted', { commit: Schema.String })
/** {@link Git.revert} stopped at a conflict and left the working tree as it was; `message` is git's output. */
export const RevertConflict = Schema.TaggedStruct('RevertConflict', { message: Schema.String })
/** The outcome of {@link Git.revert}. */
export const RevertResult = Schema.Union([Reverted, RevertConflict])
/** The outcome of {@link Git.revert}; see {@link RevertResult}. */
export type RevertResult = typeof RevertResult.Type

/** {@link Git.merge} made merge commit `commit`. */
export const Merged = Schema.TaggedStruct('Merged', { commit: Schema.String })
/** {@link Git.merge} stopped at a conflict and left the working tree as it was; `message` is git's output. */
export const MergeConflict = Schema.TaggedStruct('MergeConflict', { message: Schema.String })
/** The outcome of {@link Git.merge}. */
export const MergeResult = Schema.Union([Merged, MergeConflict])
/** The outcome of {@link Git.merge}; see {@link MergeResult}. */
export type MergeResult = typeof MergeResult.Type

/** {@link Git.mergeText} merged without conflicts; `text` is the merged file. */
export const TextMergeClean = Schema.TaggedStruct('TextMergeClean', { text: Schema.String })
/**
 * {@link Git.mergeText} found `conflicts` conflicting hunks (git counts at most 127); `text` is the
 * merged file with git's conflict markers.
 */
export const TextMergeConflicted = Schema.TaggedStruct('TextMergeConflicted', {
  text: Schema.String,
  conflicts: Schema.Int
})
/** The outcome of {@link Git.mergeText}. */
export const TextMerge = Schema.Union([TextMergeClean, TextMergeConflicted])
/** The outcome of {@link Git.mergeText}; see {@link TextMerge}. */
export type TextMerge = typeof TextMerge.Type

/** The author of a commit {@link Git.commitAll} or {@link Git.commitPaths} makes. */
export interface GitAuthor {
  readonly name: string
  readonly email: string
}

/**
 * Where a directory sits in its repository. `linked` is true in a linked worktree. `mainCheckout`
 * is the repository's main checkout, or `None` when the repository has none that can be named (a
 * bare repository, a separate git directory).
 */
export interface GitCheckout {
  readonly linked: boolean
  readonly mainCheckout: Option.Option<string>
}

/**
 * Every git capability dia uses, as `dia-git` provides it under {@link GitKey}. Each operation
 * fails with {@link GitError} unless its doc says otherwise, and interrupting one stops its git
 * process. Directories are OS paths; file paths in and out are relative to the repository and
 * `/`-separated.
 */
export interface Git {
  /** The {@link GitCheckout} of `cwd`, or `None` when it is not in a repository. Never fails. */
  readonly checkout: (cwd: string) => Effect.Effect<Option.Option<GitCheckout>>
  /** Initialises a repository in `cwd`. */
  readonly init: (cwd: string) => Effect.Effect<void, GitError>
  /** Stages every change in `cwd` and commits it as `author` with `message`, skipping hooks and signing. */
  readonly commitAll: (
    cwd: string,
    commit: { readonly message: string; readonly author: GitAuthor }
  ) => Effect.Effect<void, GitError>
  /**
   * Stages `paths` in `cwd` and commits those paths only, as `author` with `message`, skipping
   * hooks and signing. Other staged and unstaged changes stay as they were. Every path must exist
   * in the working tree or the index.
   */
  readonly commitPaths: (
    cwd: string,
    paths: ReadonlyArray<string>,
    commit: { readonly message: string; readonly author: GitAuthor }
  ) => Effect.Effect<void, GitError>
  /** The full commit id `rev` names in `cwd`, or `None` when it names no commit. */
  readonly resolveCommit: (
    cwd: string,
    rev: string
  ) => Effect.Effect<Option.Option<string>, GitError>
  /** Whether local branch `branch` exists in `repo`. */
  readonly branchExists: (repo: string, branch: string) => Effect.Effect<boolean, GitError>
  /** The branch checked out in `cwd`, or `None` when `HEAD` is detached. */
  readonly currentBranch: (cwd: string) => Effect.Effect<Option.Option<string>, GitError>
  /** The changed paths in `cwd`'s working tree, untracked files included; a rename is one entry. */
  readonly status: (cwd: string) => Effect.Effect<ReadonlyArray<GitStatusEntry>, GitError>
  /**
   * The patch text of `git diff <revisions> -- <paths>` in `cwd`. No revisions diffs the working
   * tree against the index; no paths diffs every file. With `renames`, a renamed file is one
   * rename patch whatever the repository configures, provided `paths` covers both of its paths.
   * Without it, the repository's `diff.renames` setting decides.
   */
  readonly diff: (
    cwd: string,
    options?: {
      readonly revisions?: ReadonlyArray<string>
      readonly paths?: ReadonlyArray<string>
      readonly renames?: boolean
    }
  ) => Effect.Effect<string, GitError>
  /** The output of `git log <options>` in `cwd`, with paths printed unquoted. */
  readonly log: (cwd: string, options: ReadonlyArray<string>) => Effect.Effect<string, GitError>
  /**
   * The tracked files under `cwd` and the untracked ones `.gitignore` does not exclude. Fails when
   * `cwd` is not in a repository.
   */
  readonly listFiles: (cwd: string) => Effect.Effect<ReadonlyArray<string>, GitError>
  /** The untracked, gitignored files in `repo` that match the patterns in the file `patternsFile`. */
  readonly ignoredMatching: (
    repo: string,
    patternsFile: string
  ) => Effect.Effect<ReadonlyArray<string>, GitError>
  /** The URL of remote `remote` in `cwd`, or `None` when no such remote exists. */
  readonly remoteUrl: (
    cwd: string,
    remote: string
  ) => Effect.Effect<Option.Option<string>, GitError>
  /** Adds remote `remote` with `url`, or sets its URL when it exists. */
  readonly setRemoteUrl: (cwd: string, remote: string, url: string) => Effect.Effect<void, GitError>
  /** Fetches `remote`, pruning branches it deleted. */
  readonly fetch: (cwd: string, remote: string) => Effect.Effect<void, GitError>
  /** Pushes `refspec` to `remote`. */
  readonly push: (cwd: string, remote: string, refspec: string) => Effect.Effect<void, GitError>
  /**
   * Adds a worktree of `repo` at `path` checking out `branch`; with `createBranch` the branch is
   * created from `startPoint`, or from `repo`'s `HEAD` when `startPoint` is absent. A remote-tracking
   * `startPoint` becomes the new branch's upstream.
   */
  readonly addWorktree: (
    repo: string,
    path: string,
    branch: string,
    options: { readonly createBranch: boolean; readonly startPoint?: string }
  ) => Effect.Effect<void, GitError>
  /**
   * The branch `remote`'s `HEAD` names in `cwd`, short form (`origin/main`), or `None` when
   * `refs/remotes/<remote>/HEAD` is not set.
   */
  readonly remoteHead: (
    cwd: string,
    remote: string
  ) => Effect.Effect<Option.Option<string>, GitError>
  /**
   * Creates `refs/remotes/<remote>/HEAD` in `cwd` from the remote's advertised `HEAD` when it is
   * not set, unless `remote.<remote>.followRemoteHEAD`, or else `fetch.followRemoteHEAD`, is
   * `never`. An existing symbolic ref is left unchanged, even when it names a deleted branch.
   * Contacts the remote only when the ref is missing. Succeeds without creating it when git cannot
   * set one from the remote (the remote advertises no `HEAD`, several candidates, or its default
   * branch is not fetched); read the result with {@link Git.remoteHead}. Fails when the remote
   * cannot be reached.
   */
  readonly createMissingRemoteHead: (cwd: string, remote: string) => Effect.Effect<void, GitError>
  /**
   * Checks out local branch `branch` in `cwd`. A name with no local branch but one remote branch of
   * that name creates a local branch tracking it. Fails, leaving the working tree as it was, when
   * the switch would overwrite local changes.
   */
  readonly switchBranch: (cwd: string, branch: string) => Effect.Effect<void, GitError>
  /**
   * Removes the worktree at `path`. Without `force` it fails when the tree has modified or
   * untracked files. It does not start the `git fsmonitor--daemon` for the tree.
   */
  readonly removeWorktree: (
    repo: string,
    path: string,
    options: { readonly force: boolean }
  ) => Effect.Effect<void, GitError>
  /** Drops the registration of `repo`'s worktrees whose directory is gone. */
  readonly pruneWorktrees: (repo: string) => Effect.Effect<void, GitError>
  /** The paths of `repo`'s worktrees, the main one first, as git prints them. */
  readonly listWorktrees: (repo: string) => Effect.Effect<ReadonlyArray<string>, GitError>
  /** Tells git that worktrees of `repo` now live at `paths`. */
  readonly repairWorktrees: (
    repo: string,
    paths: ReadonlyArray<string>
  ) => Effect.Effect<void, GitError>
  /** Stops the `git fsmonitor--daemon` watching `cwd`. Succeeds when none runs; never fails. */
  readonly stopFsmonitor: (cwd: string) => Effect.Effect<void>
  /** The best common ancestor commit of `a` and `b` in `cwd`, or `None` when they share no history. */
  readonly mergeBase: (
    cwd: string,
    a: string,
    b: string
  ) => Effect.Effect<Option.Option<string>, GitError>
  /**
   * Records `cwd`'s working tree (tracked files and the untracked files `.gitignore` does not
   * exclude) as a parentless commit with `message`, points every ref in `refs` at it, and returns
   * the commit's id. Leaves the index, `HEAD` and the working tree unchanged, and needs no git
   * identity configured.
   */
  readonly snapshot: (
    cwd: string,
    refs: Arr.NonEmptyReadonlyArray<string>,
    message: string
  ) => Effect.Effect<string, GitError>
  /** The refs under the ref folder `prefix` (a name ending in `/`) in `cwd`'s repository, in name order. */
  readonly refs: (cwd: string, prefix: string) => Effect.Effect<ReadonlyArray<GitRef>, GitError>
  /**
   * Deletes every ref in `refs` from `cwd`'s repository, all or none. A ref that does not exist is
   * not an error.
   */
  readonly deleteRefs: (
    cwd: string,
    refs: Arr.NonEmptyReadonlyArray<string>
  ) => Effect.Effect<void, GitError>
  /**
   * The files that differ between commits `from` and `to`. With `renames`, a file removed from one
   * path and added at another with at least 50% similarity is one `renamed` change; without it, a
   * rename is a deletion and an addition.
   */
  readonly changedFiles: (
    cwd: string,
    from: string,
    to: string,
    options?: { readonly renames?: boolean }
  ) => Effect.Effect<ReadonlyArray<GitFileChange>, GitError>
  /**
   * Makes one commit in `cwd`, with `message` by `author`, that reverts every commit in `commits`
   * (list them newest first). On a conflict it aborts, leaving the working tree as it was, and
   * returns `RevertConflict`. Fails when git cannot run or refuses to start, for example because
   * uncommitted changes would be overwritten.
   */
  readonly revert: (
    cwd: string,
    commits: Arr.NonEmptyReadonlyArray<string>,
    options: { readonly message: string; readonly author: GitAuthor }
  ) => Effect.Effect<RevertResult, GitError>
  /**
   * Merges `branch` into the branch checked out in `cwd` with a merge commit, even when a fast
   * forward is possible, with `message` by `author`. On a conflict it aborts, leaving the working
   * tree as it was, and returns `MergeConflict`. Fails when git cannot run or refuses to start,
   * for example because uncommitted changes would be overwritten.
   */
  readonly merge: (
    cwd: string,
    branch: string,
    options: { readonly message: string; readonly author: GitAuthor }
  ) => Effect.Effect<MergeResult, GitError>
  /**
   * Moves the branch checked out in `cwd` forward to `rev` and updates the files, when the
   * branch's commit is an ancestor of `rev`. Fails without changing anything when the move is not
   * a fast forward or would overwrite a local file.
   */
  readonly fastForward: (cwd: string, rev: string) => Effect.Effect<void, GitError>
  /**
   * Merges the changes from `base` to `theirs` into `ours`, as `git merge-file -p` does, and
   * returns the merged text. Reads and writes no repository.
   */
  readonly mergeText: (texts: {
    readonly ours: string
    readonly base: string
    readonly theirs: string
  }) => Effect.Effect<TextMerge, GitError>
  /** The content of `path` at commit `rev` in `cwd`, or `None` when that commit has no such file. */
  readonly fileAt: (
    cwd: string,
    rev: string,
    path: string
  ) => Effect.Effect<Option.Option<string>, GitError>
}

const GIT_MEMBERS = [
  'init',
  'commitAll',
  'commitPaths',
  'resolveCommit',
  'branchExists',
  'currentBranch',
  'status',
  'diff',
  'log',
  'listFiles',
  'ignoredMatching',
  'remoteUrl',
  'setRemoteUrl',
  'fetch',
  'push',
  'addWorktree',
  'remoteHead',
  'createMissingRemoteHead',
  'switchBranch',
  'removeWorktree',
  'pruneWorktrees',
  'listWorktrees',
  'checkout',
  'repairWorktrees',
  'stopFsmonitor',
  'mergeBase',
  'snapshot',
  'refs',
  'deleteRefs',
  'changedFiles',
  'revert',
  'merge',
  'fastForward',
  'mergeText',
  'fileAt'
] as const satisfies ReadonlyArray<keyof Git>

const isGit = (value: unknown): value is Git =>
  GIT_MEMBERS.every(
    (member) => Predicate.hasProperty(value, member) && Predicate.isFunction(value[member])
  )

/**
 * The key `dia-git` provides {@link Git} under, named `git`. A value counts as provided when every
 * member of {@link Git} is a function. Plugins read it with `ctx.whenProvided`; host code with
 * the registry's `use`.
 */
export const GitKey = ServiceKey.make('git', isGit)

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
