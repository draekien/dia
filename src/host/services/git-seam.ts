import { ServiceKey } from '@shared/plugin/api'
import { type Array as Arr, Data, type Effect, type Option, Predicate, Schema } from 'effect'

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
