import type { Git } from '@dia-plugin/dia-git/git'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import {
  Data,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Random,
  Result,
  Schedule,
  Schema
} from 'effect'
import { LeftoverDeletionRefused, LeftoverNotDeleted, WorktreeNotDiscarded } from './calls'
import { generateWorktreeSlug } from './worktree-slug'
import type { WorktreeInfo, WorktreeOwner } from './worktrees'
import {
  type IncludedFileFailure,
  type ReleaseOutcome,
  WorktreeCreateError,
  WorktreeIncludeError,
  WorktreeKept,
  WorktreeReattachError,
  WorktreeReleased,
  type Worktrees
} from './worktrees'

const INCLUDE_FILE = '.worktreeinclude'

const COPY_CONCURRENCY = 8

const MAX_SLUG_ATTEMPTS = 50

const DELETE_WAIT = Schedule.spaced(Duration.millis(250)).pipe(
  Schedule.upTo({ duration: Duration.seconds(3) })
)

class DirectoryNotEmpty extends Data.TaggedError('DirectoryNotEmpty') {}

const isNotFound = (error: PlatformError.PlatformError | DirectoryNotEmpty): boolean =>
  error._tag === 'PlatformError' && error.reason._tag === 'NotFound'

const isRetryable = (error: PlatformError.PlatformError | DirectoryNotEmpty): boolean =>
  error._tag === 'PlatformError' && !isNotFound(error)

const causeMessage = (error: PlatformError.PlatformError): string => {
  const cause = error.reason.cause
  return Predicate.hasProperty(cause, 'message') && Predicate.isString(cause.message)
    ? cause.message
    : error.message
}

const firstPart = (error: PlatformError.PlatformError, separator: string | RegExp): string => {
  const message = causeMessage(error)
  return message.split(separator)[0] ?? message
}

const copyFailureReason = (error: PlatformError.PlatformError): string => firstPart(error, ', ')

const deletionFailureReason = (error: PlatformError.PlatformError): string =>
  firstPart(error, /\r?\n/)

const comparablePath = (value: string): string => {
  const forward = value.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-zA-Z]:/.test(forward) ? forward.toLowerCase() : forward
}

/** git no longer lists the worktree, and its directory still holds files dia may delete; `reason` is the deletion error. */
export const LeftOnDisk = Schema.TaggedStruct('LeftOnDisk', { reason: Schema.String })
export type LeftOnDisk = typeof LeftOnDisk.Type

/** What {@link GitCommands.releaseWorktree} reports: a {@link ReleaseOutcome}, or files left on disk. */
export type GitRelease = ReleaseOutcome | LeftOnDisk

/** What {@link GitCommands.forceRemoveWorktree} reports when git no longer lists the tree. */
export type GitDiscard = WorktreeReleased | LeftOnDisk

/** Deletes the directory of a released worktree; supplied by git-ops, which owns the file system. */
export type RemoveDirectory = (
  info: WorktreeInfo
) => Effect.Effect<void, LeftoverNotDeleted | LeftoverDeletionRefused>

type Listed = 'yes' | 'no' | 'unknown'

const MAX_SLUG_LENGTH = 40

/**
 * Reduces free text to a branch- and directory-safe name: lowercase letters, digits and single
 * hyphens, at most 40 characters, with no leading or trailing hyphen. Returns an empty string when
 * `text` holds no letter or digit, so callers must fall back to a generated name.
 */
export const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, '')

/**
 * The {@link Worktrees} operations the `worktrees` plugin runs against git, with a release that also
 * reports files left on disk, plus the user's Discard and the deletion of a released worktree's
 * directory. None of them deletes a branch.
 */
export interface GitCommands extends Omit<Worktrees, 'releaseWorktree'> {
  /**
   * Removes a worktree without `--force`. `WorktreeKept` when git refused or the files' origin is
   * unknown; `LeftOnDisk` when git unregistered it but its files could not all be deleted.
   */
  readonly releaseWorktree: (info: WorktreeInfo, paneId: PaneId) => Effect.Effect<GitRelease>
  /**
   * The user's Discard: removes the tree even with modified or untracked files. `LeftOnDisk` when
   * files stay. Fails with {@link WorktreeNotDiscarded}, deleting nothing, when git refused and
   * still lists the tree or cannot be asked.
   */
  readonly forceRemoveWorktree: (
    info: WorktreeInfo,
    paneId: PaneId
  ) => Effect.Effect<GitDiscard, WorktreeNotDiscarded>
  /**
   * Deletes the directory at `info.path` and everything in it, waiting up to 3 s for a process to
   * release it; a missing path succeeds. Fails with {@link LeftoverDeletionRefused}, deleting
   * nothing, when the path is a drive root, is the source repository or contains it, or when git
   * lists it or cannot say whether it does; fails with {@link LeftoverNotDeleted} when the file
   * system rejected the delete. Pass only a path the ledger recorded for a worktree dia created.
   */
  readonly deleteWorktreeDirectory: RemoveDirectory
}

/**
 * Builds the {@link GitCommands} the `worktrees` plugin runs through `git`, the `dia-git` service.
 * Each `createWorktree` call creates the new worktree in the folder `worktreesFolder` gives at that
 * moment. Run it with the Node file system and path services provided.
 */
export const makeGitOps = (worktreesFolder: Effect.Effect<string>, git: Git) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const branchExists = Effect.fn('GitOps.branchExists')(function* (
      sourceRepo: string,
      paneId: PaneId,
      branch: string
    ) {
      return yield* git
        .branchExists(sourceRepo, branch)
        .pipe(Effect.mapError((cause) => new WorktreeCreateError({ paneId, sourceRepo, cause })))
    })

    // A worktree's directory is removed on graceful shutdown but its branch persists (and
    // lingers after a pane is closed), so a fresh pane can generate a name whose branch already
    // exists even though no directory does -- both must be checked. After a bounded number of
    // clashes (astronomically unlikely) fall back to appending random hex to force a unique name.
    const findAvailableWorktreeName = Effect.fn('GitOps.findAvailableWorktreeName')(function* (
      sourceRepo: string,
      paneId: PaneId,
      nameHint: Option.Option<string>
    ) {
      const hinted = nameHint.pipe(
        Option.map(slugify),
        Option.filter((slug) => slug !== '')
      )
      const folder = yield* worktreesFolder
      const candidate = (slug: string) => ({
        path: path.join(folder, slug),
        branch: `dia/${slug}`
      })
      const isFree = Effect.fnUntraced(function* (slug: string) {
        const { path: dirPath, branch } = candidate(slug)
        const dirTaken = yield* fs.exists(dirPath).pipe(Effect.orElseSucceed(() => false))
        return !dirTaken && !(yield* branchExists(sourceRepo, paneId, branch))
      })
      const nextBase = Option.isSome(hinted) ? Effect.succeed(hinted.value) : generateWorktreeSlug()
      const randomSuffix = Effect.map(Random.nextIntBetween(0x1000, 0x10000), (n) => n.toString(16))

      for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
        const base = yield* nextBase
        const slug = Option.isSome(hinted) && attempt > 0 ? `${base}-${yield* randomSuffix}` : base
        if (yield* isFree(slug)) return candidate(slug)
      }
      return candidate(`${yield* nextBase}-${yield* randomSuffix}`)
    })

    const fetchRemoteOf = Effect.fn('GitOps.fetchRemoteOf')(function* (
      sourceRepo: string,
      paneId: PaneId,
      base: string
    ) {
      const [remote = ''] = base.split('/')
      const url = yield* git.remoteUrl(sourceRepo, remote).pipe(Effect.orElseSucceed(Option.none))
      if (Option.isNone(url)) return
      yield* git.fetch(sourceRepo, remote).pipe(
        Effect.tap(() => Effect.logInfo('Fetched the base branch remote', { paneId, remote })),
        Effect.catch((error) =>
          Effect.logWarning('Could not fetch the base branch remote; using the local copy', {
            paneId,
            remote,
            error: error.message
          })
        )
      )
    })

    const createWorktree = Effect.fn('GitOps.createWorktree')(function* (
      sourceRepo: string,
      owner: WorktreeOwner,
      nameHint: Option.Option<string>,
      base?: string
    ) {
      const paneId = owner.paneId
      if (base !== undefined) yield* fetchRemoteOf(sourceRepo, paneId, base)
      const { path: worktreePath, branch } = yield* findAvailableWorktreeName(
        sourceRepo,
        paneId,
        nameHint
      )
      yield* git
        .addWorktree(sourceRepo, worktreePath, branch, {
          createBranch: true,
          ...(base === undefined ? {} : { startPoint: base })
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new WorktreeCreateError({
                paneId,
                sourceRepo,
                cause: `git worktree add exited with code ${error.exitCode}`
              })
          )
        )

      yield* Effect.logInfo('Created worktree', { paneId, path: worktreePath, branch })
      return { path: worktreePath, branch, sourceRepo }
    })

    const resolvedPath = (value: string) =>
      fs.realPath(value).pipe(Effect.orElseSucceed(() => path.resolve(value)))

    const canonicalPath = (value: string) => Effect.map(resolvedPath(value), comparablePath)

    const listedIn = Effect.fnUntraced(function* (info: WorktreeInfo): Effect.fn.Return<Listed> {
      const listing = yield* git.listWorktrees(info.sourceRepo).pipe(Effect.result)
      if (Result.isSuccess(listing)) {
        const target = yield* canonicalPath(info.path)
        const listed = yield* Effect.forEach(listing.success, canonicalPath)
        return listed.includes(target) ? 'yes' : 'no'
      }
      const repoExists = yield* fs.exists(info.sourceRepo).pipe(Effect.orElseSucceed(() => true))
      return repoExists ? 'unknown' : 'no'
    })

    const refuseDeletion = (info: WorktreeInfo, reason: string) =>
      Effect.logWarning('Refused to delete a worktree directory', {
        path: info.path,
        reason
      }).pipe(Effect.andThen(Effect.fail(new LeftoverDeletionRefused({ path: info.path, reason }))))

    const requireNotProtected = Effect.fnUntraced(function* (info: WorktreeInfo) {
      const resolved = yield* resolvedPath(info.path)
      if (path.parse(resolved).root === resolved) {
        return yield* refuseDeletion(info, 'The folder is the root of a drive')
      }
      const target = comparablePath(resolved)
      const repo = yield* canonicalPath(info.sourceRepo)
      if (repo === target || repo.startsWith(`${target}/`)) {
        return yield* refuseDeletion(info, "The folder is the project's repository or contains it")
      }
    })

    const requireUnlisted = Effect.fnUntraced(function* (info: WorktreeInfo) {
      const listed = yield* listedIn(info)
      if (listed === 'yes') return yield* refuseDeletion(info, 'git still lists this worktree')
      if (listed === 'unknown') {
        return yield* refuseDeletion(info, 'Could not ask git whether it still lists this worktree')
      }
    })

    const deleteWorktreeDirectory = Effect.fn('GitOps.deleteWorktreeDirectory')(function* (
      info: WorktreeInfo
    ) {
      yield* requireNotProtected(info)
      yield* requireUnlisted(info).pipe(
        Effect.andThen(fs.remove(info.path, { recursive: true, force: true })),
        Effect.retry({ schedule: DELETE_WAIT, while: (error) => error._tag === 'PlatformError' }),
        Effect.catchTag('PlatformError', (error) =>
          Effect.logWarning('Could not delete a worktree directory', {
            path: info.path,
            cause: error
          }).pipe(
            Effect.andThen(
              Effect.fail(
                new LeftoverNotDeleted({ path: info.path, reason: deletionFailureReason(error) })
              )
            )
          )
        )
      )
      yield* Effect.logInfo('Deleted a worktree directory', { path: info.path })
    })

    const deleteReleasedDirectory = (info: WorktreeInfo) =>
      deleteWorktreeDirectory(info).pipe(
        Effect.as<GitDiscard>(WorktreeReleased.make({})),
        Effect.catch((error) => Effect.succeed(LeftOnDisk.make({ reason: error.reason })))
      )

    const removeIfEmpty = (directory: string) =>
      Effect.gen(function* () {
        const entries = yield* fs.readDirectory(directory)
        if (entries.length > 0) return yield* new DirectoryNotEmpty()
        yield* fs.remove(directory, { recursive: true })
      })

    const releaseUnlisted = Effect.fn('GitOps.releaseUnlisted')(function* (
      info: WorktreeInfo,
      paneId: PaneId
    ): Effect.fn.Return<GitRelease> {
      const outcome = yield* removeIfEmpty(info.path).pipe(
        Effect.retry({ schedule: DELETE_WAIT, while: isRetryable }),
        Effect.result
      )
      if (Result.isSuccess(outcome) || isNotFound(outcome.failure)) {
        yield* Effect.logInfo('Removed the empty worktree directory', { paneId, path: info.path })
        return WorktreeReleased.make({})
      }
      if (outcome.failure._tag === 'DirectoryNotEmpty') {
        const changedFiles = yield* countChangedFiles(info)
        yield* Effect.logWarning('Kept a directory git does not list, for the user to decide', {
          paneId,
          path: info.path,
          changedFiles
        })
        return WorktreeKept.make({ changedFiles })
      }
      yield* Effect.logWarning('Could not remove the empty worktree directory', {
        paneId,
        path: info.path,
        cause: outcome.failure
      })
      return LeftOnDisk.make({ reason: deletionFailureReason(outcome.failure) })
    })

    const countChangedFiles = (info: WorktreeInfo) =>
      git.status(info.path).pipe(
        Effect.map((entries) => entries.length),
        Effect.orElseSucceed(() => 0)
      )

    const routeFailedRemove = Effect.fn('GitOps.routeFailedRemove')(function* (
      info: WorktreeInfo,
      paneId: PaneId,
      listedBefore: Listed
    ): Effect.fn.Return<GitRelease> {
      if (listedBefore !== 'yes') return yield* releaseUnlisted(info, paneId)
      const listedAfter = yield* listedIn(info)
      if (listedAfter === 'no') {
        yield* Effect.logInfo('git unregistered the worktree; deleting what it left', {
          paneId,
          path: info.path
        })
        return yield* deleteReleasedDirectory(info)
      }
      const changedFiles = yield* countChangedFiles(info)
      yield* Effect.logInfo('Kept a worktree git did not remove', {
        paneId,
        path: info.path,
        changedFiles,
        listedAfter
      })
      return WorktreeKept.make({ changedFiles })
    })

    const removeCommand = (info: WorktreeInfo, force: boolean) =>
      git.removeWorktree(info.sourceRepo, info.path, { force }).pipe(
        Effect.as(0),
        Effect.catch((error) => Effect.succeed(error.exitCode))
      )

    const releaseWorktree = Effect.fn('GitOps.releaseWorktree')(function* (
      info: WorktreeInfo,
      paneId: PaneId
    ): Effect.fn.Return<GitRelease> {
      const [listedBefore] = yield* Effect.all([listedIn(info), git.stopFsmonitor(info.path)], {
        concurrency: 'unbounded'
      })
      const exitCode = yield* removeCommand(info, false)
      if (exitCode === 0) {
        yield* Effect.logInfo('Removed worktree', { paneId, path: info.path })
        return WorktreeReleased.make({})
      }
      yield* Effect.logWarning('Standard worktree remove failed', {
        paneId,
        path: info.path,
        exitCode,
        listedBefore
      })
      return yield* routeFailedRemove(info, paneId, listedBefore)
    })

    const listedAfterPrune = Effect.fnUntraced(function* (info: WorktreeInfo) {
      const listed = yield* listedIn(info)
      if (listed !== 'yes') return listed
      yield* git
        .pruneWorktrees(info.sourceRepo)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning('Could not prune worktrees', { repo: info.sourceRepo, cause: error })
          )
        )
      return yield* listedIn(info)
    })

    const forceRemoveWorktree = Effect.fn('GitOps.forceRemoveWorktree')(function* (
      info: WorktreeInfo,
      paneId: PaneId
    ): Effect.fn.Return<GitDiscard, WorktreeNotDiscarded> {
      yield* git.stopFsmonitor(info.path)
      const exitCode = yield* removeCommand(info, true)
      if (exitCode === 0) {
        yield* Effect.logInfo('Force-removed worktree', { paneId, path: info.path })
        return WorktreeReleased.make({})
      }
      const listedAfter = yield* listedAfterPrune(info)
      yield* Effect.logWarning('Forced worktree remove failed', {
        paneId,
        path: info.path,
        exitCode,
        listedAfter
      })
      if (listedAfter === 'no') return yield* deleteReleasedDirectory(info)
      return yield* new WorktreeNotDiscarded({
        path: info.path,
        reason: `git worktree remove --force exited with code ${exitCode}`
      })
    })

    const isRegisteredWorktree = Effect.fn('GitOps.isRegisteredWorktree')(function* (
      info: WorktreeInfo,
      paneId: PaneId
    ) {
      const worktrees = yield* git
        .listWorktrees(info.sourceRepo)
        .pipe(
          Effect.mapError((cause) => new WorktreeReattachError({ paneId, path: info.path, cause }))
        )
      const target = yield* canonicalPath(info.path)
      const registered = yield* Effect.forEach(worktrees, canonicalPath)
      return registered.includes(target)
    })

    const reattachWorktree = Effect.fn('GitOps.reattachWorktree')(function* (
      info: WorktreeInfo,
      paneId: PaneId
    ) {
      const pathExists = yield* fs.exists(info.path).pipe(Effect.orElseSucceed(() => false))
      if (pathExists) {
        if (yield* isRegisteredWorktree(info, paneId)) {
          yield* Effect.logInfo('Reused the worktree, which is still on disk', {
            paneId,
            path: info.path
          })
          return info
        }

        const entries = yield* fs
          .readDirectory(info.path)
          .pipe(
            Effect.mapError(
              (cause) => new WorktreeReattachError({ paneId, path: info.path, cause })
            )
          )
        if (entries.length > 0) {
          return yield* new WorktreeReattachError({
            paneId,
            path: info.path,
            cause: 'path exists, is not a registered worktree, and is not empty'
          })
        }
        yield* Effect.logWarning('Reusing an empty unregistered worktree directory', {
          paneId,
          path: info.path
        })
      }

      const branchExists = yield* git.branchExists(info.sourceRepo, info.branch).pipe(
        Effect.tapError((error) =>
          Effect.logWarning('Could not verify the branch of a worktree to reattach', {
            paneId,
            branch: info.branch,
            exitCode: error.exitCode
          })
        ),
        Effect.mapError(
          (error) =>
            new WorktreeReattachError({
              paneId,
              path: info.path,
              cause: `git rev-parse exited with code ${error.exitCode}`
            })
        )
      )
      if (!branchExists) {
        yield* Effect.logWarning('Did not reattach a worktree whose branch no longer exists', {
          paneId,
          branch: info.branch
        })
        return yield* new WorktreeReattachError({
          paneId,
          path: info.path,
          cause: `Branch ${info.branch} no longer exists`
        })
      }

      yield* git.addWorktree(info.sourceRepo, info.path, info.branch, { createBranch: false }).pipe(
        Effect.mapError(
          (error) =>
            new WorktreeReattachError({
              paneId,
              path: info.path,
              cause: `git worktree add exited with code ${error.exitCode}`
            })
        )
      )

      yield* Effect.logInfo('Reattached pane worktree', {
        paneId,
        path: info.path,
        branch: info.branch
      })
      return info
    })

    const findIncludedFiles = Effect.fn('GitOps.findIncludedFiles')(function* (
      sourceRepo: string,
      paneId: PaneId
    ) {
      const includeFile = path.join(sourceRepo, INCLUDE_FILE)
      if (!(yield* fs.exists(includeFile).pipe(Effect.orElseSucceed(() => false)))) {
        yield* Effect.logDebug('No .worktreeinclude in the project', { paneId, sourceRepo })
        return Option.none<ReadonlyArray<string>>()
      }
      const files = yield* git
        .ignoredMatching(sourceRepo, includeFile)
        .pipe(Effect.mapError((cause) => new WorktreeIncludeError({ paneId, sourceRepo, cause })))
      yield* Effect.logInfo('Matched .worktreeinclude files', { paneId, count: files.length })
      return Option.some<ReadonlyArray<string>>(files)
    })

    const copyIncludedFile = Effect.fnUntraced(function* (worktree: WorktreeInfo, file: string) {
      const destination = path.join(worktree.path, file)
      if (yield* fs.exists(destination)) return 'skipped' as const
      yield* fs.makeDirectory(path.dirname(destination), { recursive: true })
      yield* fs.copyFile(path.join(worktree.sourceRepo, file), destination)
      return 'copied' as const
    })

    const copyIncludedFiles = Effect.fn('GitOps.copyIncludedFiles')(function* (
      worktree: WorktreeInfo,
      files: ReadonlyArray<string>,
      paneId: PaneId
    ) {
      const outcomes = yield* Effect.forEach(
        files,
        (file) =>
          copyIncludedFile(worktree, file).pipe(
            Effect.catch((error) =>
              Effect.succeed<IncludedFileFailure>({ path: file, reason: copyFailureReason(error) })
            )
          ),
        { concurrency: COPY_CONCURRENCY }
      )
      const failures: Array<IncludedFileFailure> = []
      let skipped = 0
      for (const outcome of outcomes) {
        if (outcome === 'skipped') skipped++
        else if (outcome !== 'copied') failures.push(outcome)
      }
      yield* Effect.logInfo('Copied .worktreeinclude files', {
        paneId,
        path: worktree.path,
        matched: files.length,
        skipped,
        failed: failures.length
      })
      if (failures.length > 0) {
        yield* Effect.logWarning('Some .worktreeinclude files were not copied', {
          paneId,
          failures
        })
      }
      return failures
    })

    const gitOps: GitCommands = {
      createWorktree,
      releaseWorktree,
      forceRemoveWorktree,
      deleteWorktreeDirectory,
      reattachWorktree,
      findIncludedFiles,
      copyIncludedFiles
    }
    return gitOps
  })
