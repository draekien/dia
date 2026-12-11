import {
  GitKey,
  type GitOps,
  type HostPluginContext,
  type PluginSetup,
  WorktreesKey
} from '@dia/plugin'
import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Config, Effect, Path } from 'effect'
import {
  DeleteLeftover,
  DiscardWorktree,
  EndLockHolder,
  FindLockHolders,
  FollowWorkspaceSettings,
  FollowWorktreesFolder,
  KeepWorktree,
  SetProjectWorkspaceOverride,
  SetWorkspaceDefaults,
  SetWorktreesFolder,
  WatchWorktrees
} from './calls'
import { repairWorktrees } from './folder-move'
import { type GitCommands, makeGitOps } from './git-ops'
import { type Ledger, makeLedger, worktreeMigrations } from './ledger'
import { makeLockHolderLookup } from './lock-holders'
import { makeWorkspaceSettings } from './workspace-settings'

/**
 * Composes `git` and `ledger` into the {@link GitOps} the plugin provides: every create, reattach
 * and release is recorded in the ledger, and a release that leaves files on disk returns
 * `WorktreeReleased` with the folder tracked as `Leftover`.
 */
export const recordingGitOps = (git: GitCommands, ledger: Ledger): GitOps => ({
  ...git,
  createWorktree: (sourceRepo, owner, nameHint, base) =>
    git
      .createWorktree(sourceRepo, owner, nameHint, base)
      .pipe(Effect.tap((info) => ledger.recordCreated(info, owner))),
  reattachWorktree: (info, paneId) =>
    git
      .reattachWorktree(info, paneId)
      .pipe(Effect.tap((attached) => ledger.recordReattached(attached, paneId))),
  releaseWorktree: (info, paneId) =>
    ledger.release(info, paneId, git.releaseWorktree(info, paneId), git.deleteWorktreeDirectory)
})

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const sql = yield* ctx.database(worktreeMigrations)
    const ledger = yield* makeLedger(sql)
    yield* ctx.onPathsMoved((move) =>
      Effect.gen(function* () {
        yield* repairWorktrees(yield* ledger.movePaths(move), yield* makeGit)
      }).pipe(Effect.provide(NodeServices.layer))
    )
    const path = yield* Path.Path
    yield* ctx.serve(WatchWorktrees, () => ledger.changes)
    yield* ctx.serve(KeepWorktree, ({ path }) => ledger.keep(path))
    const systemRoot = yield* Config.String('SystemRoot').pipe(
      Config.withDefault('C:\\Windows'),
      Effect.orElseSucceed(() => 'C:\\Windows')
    )
    const lockHolders = yield* makeLockHolderLookup({
      mainPid: process.ppid,
      powershell:
        process.platform === 'win32'
          ? path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
          : undefined
    })
    yield* ctx.serve(FindLockHolders, ({ path }) =>
      ledger.requireLeftover(path).pipe(Effect.andThen(lockHolders.find(path)))
    )
    yield* ctx.serve(EndLockHolder, ({ path, pid, startedAt }) =>
      ledger.requireLeftover(path).pipe(Effect.andThen(lockHolders.end(path, pid, startedAt)))
    )
    const settings = yield* makeWorkspaceSettings(ctx.dataDir)
    yield* ctx.serve(FollowWorkspaceSettings, () => settings.follow)
    yield* ctx.serve(SetWorkspaceDefaults, ({ defaults }) => settings.setDefaults(defaults))
    yield* ctx.serve(SetProjectWorkspaceOverride, ({ projectId, override }) =>
      settings.setProjectOverride(projectId, override)
    )
    yield* ctx.serve(FollowWorktreesFolder, () => settings.followWorktreesFolder)
    yield* ctx.serve(SetWorktreesFolder, ({ folder }) => settings.setWorktreesFolder(folder))
    yield* ctx.whenProvided([GitKey], ({ git: provided }) =>
      Effect.gen(function* () {
        const git = yield* makeGitOps(settings.worktreesFolder, provided).pipe(
          Effect.provide(NodeServices.layer)
        )
        yield* ctx.serve(DiscardWorktree, ({ path }) =>
          ledger.discard(path, git.forceRemoveWorktree)
        )
        yield* ctx.serve(DeleteLeftover, ({ path }) =>
          ledger.deleteLeftover(path, git.deleteWorktreeDirectory)
        )
        yield* ctx.provide(WorktreesKey, recordingGitOps(git, ledger))
        yield* Effect.forkScoped(ledger.retryLeftovers(git.deleteWorktreeDirectory))
        yield* Effect.logInfo('Worktrees service provided', { plugin: ctx.name })
      })
    )
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
