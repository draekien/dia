import type { Git, GitError, GitFileChange, GitRef } from '@dia-plugin/dia-git/git'
import { Array as Arr, Effect, Option } from 'effect'
import {
  ChangesUnavailable,
  type Comparison,
  NoBaseBranch,
  NoCommits,
  NoTurns,
  type TurnChanges,
  TurnFinished,
  TurnOpen,
  ViewFiles,
  type WorkingTreeView
} from './calls'

const REF_ROOT = 'refs/dia/checkpoints'

type Edge = 'start' | 'end'

interface TurnRecord {
  readonly turn: number
  readonly prompt: string
  readonly start: string
  readonly end: string | undefined
}

const runFolder = (runId: string) => `${REF_ROOT}/${runId}/`

const refOf = (runId: string, turn: number, edge: Edge) => `${runFolder(runId)}${turn}/${edge}`

const workingTreeRef = (runId: string) => `${runFolder(runId)}working-tree`

const runIdOf = (ref: string): Option.Option<string> => {
  const rest = ref.slice(`${REF_ROOT}/`.length)
  const slash = rest.indexOf('/')
  return slash > 0 ? Option.some(rest.slice(0, slash)) : Option.none()
}

const LOCAL_BASE_BRANCHES = ['main', 'master'] as const

type MissingBase = NoTurns | NoBaseBranch | NoCommits

interface Base {
  readonly commit: string
  readonly branch?: string
}

const recordsOf = (runId: string, refs: ReadonlyArray<GitRef>): ReadonlyArray<TurnRecord> => {
  const byTurn = new Map<number, { prompt?: string; start?: string; end?: string }>()
  for (const ref of refs) {
    const [turnText, edge] = ref.name.slice(runFolder(runId).length).split('/')
    const turn = Number(turnText)
    if (!Number.isInteger(turn) || (edge !== 'start' && edge !== 'end')) continue
    const record = byTurn.get(turn) ?? {}
    byTurn.set(
      turn,
      edge === 'start'
        ? { ...record, prompt: ref.subject, start: ref.commit }
        : { ...record, end: ref.commit }
    )
  }
  return [...byTurn.entries()]
    .flatMap(([turn, { prompt = '', start, end }]) =>
      start === undefined ? [] : [{ turn, prompt, start, end }]
    )
    .sort((a, b) => a.turn - b.turn)
}

/**
 * The turn snapshots of runs, kept as refs in each run's repository. Call `beginTurn` and
 * `endTurn` as a run's turns start and end, and read them back with `turns` and `fileDiff`; read
 * the working tree against a base with `viewFiles`. Every
 * method takes the run's id and its working directory, and fails with `GitError` when git does
 * (for example when the directory is not in a repository).
 */
export interface Checkpoints {
  /**
   * Records the start of run `runId`'s next turn with `prompt`. A previous turn with no end ends
   * at the same snapshot.
   */
  readonly beginTurn: (runId: string, cwd: string, prompt: string) => Effect.Effect<void, GitError>
  /** Records the end of run `runId`'s latest turn, replacing an end it had. Does nothing when the run has no turn. */
  readonly endTurn: (runId: string, cwd: string) => Effect.Effect<void, GitError>
  /** Run `runId`'s turns in order, finished ones with the files they changed. */
  readonly turns: (
    runId: string,
    cwd: string
  ) => Effect.Effect<ReadonlyArray<TurnChanges>, GitError>
  /**
   * Reads `view` of run `runId` now: resolves the view's base, records `cwd`'s working tree as the
   * run's latest snapshot, and returns the files that differ between them with the reading that
   * names both. Reports {@link NoTurns}, {@link NoBaseBranch} or {@link NoCommits}, without
   * recording a snapshot, when the base does not exist. Leaves the index, `HEAD` and the working
   * tree unchanged.
   */
  readonly viewFiles: (
    runId: string,
    cwd: string,
    view: WorkingTreeView
  ) => Effect.Effect<ViewFiles | MissingBase, GitError>
  /**
   * The patch of `path` in `comparison` of run `runId`: a finished turn's start against its end,
   * or a reading's base against its snapshot. Pass `previousPath` for a renamed file to get the
   * patch between the two paths. Fails with {@link ChangesUnavailable} when the turn is not
   * recorded or has no end.
   */
  readonly fileDiff: (
    runId: string,
    cwd: string,
    comparison: Comparison,
    path: string,
    previousPath?: string
  ) => Effect.Effect<string, GitError | ChangesUnavailable>
  /**
   * Deletes run `runId`'s turns from the repository of `cwd`, so its next turn is turn 1. Call it
   * when the run's conversation is reset. Readings {@link Checkpoints.viewFiles} already reported
   * stay readable.
   */
  readonly forgetTurns: (runId: string, cwd: string) => Effect.Effect<void, GitError>
  /** Deletes every record of run `runId` from the repository of `cwd`. */
  readonly forget: (runId: string, cwd: string) => Effect.Effect<void, GitError>
  /**
   * Deletes the records of every run in the repository of `cwd` whose id is not in `keep`, and logs
   * the deleted run ids at info level. All or none: a `GitError` leaves every record in place.
   */
  readonly forgetAllExcept: (
    cwd: string,
    keep: ReadonlySet<string>
  ) => Effect.Effect<void, GitError>
}

/** Builds {@link Checkpoints} over `git`. It keeps each finished turn's file list in memory. */
export const makeCheckpoints = (git: Git): Checkpoints => {
  const fileLists = new Map<string, ReadonlyArray<GitFileChange>>()

  const records = (runId: string, cwd: string) =>
    Effect.map(git.refs(cwd, runFolder(runId)), (refs) => recordsOf(runId, refs))

  const filesOf = Effect.fnUntraced(function* (cwd: string, start: string, end: string) {
    const key = `${start}..${end}`
    const cached = fileLists.get(key)
    if (cached !== undefined) return cached
    const files = yield* git.changedFiles(cwd, start, end, { renames: true })
    fileLists.set(key, files)
    return files
  })

  const baseBranch = Effect.fnUntraced(function* (cwd: string) {
    const remote = yield* git.remoteHead(cwd, 'origin')
    if (Option.isSome(remote) && Option.isSome(yield* git.resolveCommit(cwd, remote.value))) {
      return remote
    }
    for (const branch of LOCAL_BASE_BRANCHES) {
      if (yield* git.branchExists(cwd, branch)) return Option.some(branch)
    }
    return Option.none<string>()
  })

  const baseOf = Effect.fnUntraced(function* (
    runId: string,
    cwd: string,
    view: WorkingTreeView
  ): Effect.fn.Return<Base | MissingBase, GitError> {
    switch (view._tag) {
      case 'Uncommitted': {
        const head = yield* git.resolveCommit(cwd, 'HEAD')
        return Option.isSome(head) ? { commit: head.value } : NoCommits.make({})
      }
      case 'SinceSessionStart': {
        const first = (yield* records(runId, cwd)).at(0)
        return first === undefined ? NoTurns.make({}) : { commit: first.start }
      }
      case 'BranchVsBase': {
        const branch = yield* baseBranch(cwd)
        const head = yield* git.resolveCommit(cwd, 'HEAD')
        if (Option.isNone(branch) || Option.isNone(head)) return NoBaseBranch.make({})
        const base = yield* git.mergeBase(cwd, 'HEAD', branch.value)
        return Option.isSome(base)
          ? { commit: base.value, branch: branch.value }
          : NoBaseBranch.make({})
      }
    }
  })

  const turnRevisions = Effect.fnUntraced(function* (runId: string, cwd: string, turn: number) {
    const record = (yield* records(runId, cwd)).find((candidate) => candidate.turn === turn)
    if (record?.end === undefined) return yield* new ChangesUnavailable({ runId })
    return [record.start, record.end]
  })

  const deleteAll = (cwd: string, names: ReadonlyArray<string>) =>
    Arr.isReadonlyArrayNonEmpty(names) ? git.deleteRefs(cwd, names) : Effect.void

  return {
    forgetTurns: Effect.fnUntraced(function* (runId, cwd) {
      const turnRefs = (yield* git.refs(cwd, runFolder(runId)))
        .map((ref) => ref.name)
        .filter((name) => name !== workingTreeRef(runId))
      yield* deleteAll(cwd, turnRefs)
      yield* Effect.logDebug('Deleted the turns of a run', { runId, refs: turnRefs.length })
    }),
    forget: Effect.fnUntraced(function* (runId, cwd) {
      const refs = yield* git.refs(cwd, runFolder(runId))
      yield* deleteAll(
        cwd,
        refs.map((ref) => ref.name)
      )
      yield* Effect.logDebug('Deleted the records of a run', { runId, refs: refs.length })
    }),
    forgetAllExcept: Effect.fnUntraced(function* (cwd, keep) {
      const orphaned = (yield* git.refs(cwd, `${REF_ROOT}/`)).flatMap((ref) =>
        Option.match(runIdOf(ref.name), {
          onNone: () => [],
          onSome: (runId) => (keep.has(runId) ? [] : [{ name: ref.name, runId }])
        })
      )
      yield* deleteAll(
        cwd,
        orphaned.map((ref) => ref.name)
      )
      const runIds = Arr.dedupe(orphaned.map((ref) => ref.runId))
      if (runIds.length > 0) {
        yield* Effect.logInfo('Deleted the records of deleted runs', { cwd, runIds })
      }
    }),
    beginTurn: Effect.fnUntraced(function* (runId, cwd, prompt) {
      const last = (yield* records(runId, cwd)).at(-1)
      const turn = (last?.turn ?? 0) + 1
      const closesLast = last !== undefined && last.end === undefined
      yield* git.snapshot(
        cwd,
        [refOf(runId, turn, 'start'), ...(closesLast ? [refOf(runId, last.turn, 'end')] : [])],
        prompt
      )
      yield* Effect.logDebug('Recorded a turn start', { runId, turn, closesLast })
    }),
    endTurn: Effect.fnUntraced(function* (runId, cwd) {
      const last = (yield* records(runId, cwd)).at(-1)
      if (last === undefined) {
        return yield* Effect.logDebug('No turn to end', { runId })
      }
      yield* git.snapshot(cwd, [refOf(runId, last.turn, 'end')], `End of turn ${last.turn}`)
      yield* Effect.logDebug('Recorded a turn end', { runId, turn: last.turn })
    }),
    turns: Effect.fnUntraced(function* (runId, cwd) {
      return yield* Effect.forEach(
        yield* records(runId, cwd),
        ({ turn, prompt, start, end }): Effect.Effect<TurnChanges, GitError> =>
          end === undefined
            ? Effect.succeed(TurnOpen.make({ turn, prompt }))
            : Effect.map(filesOf(cwd, start, end), (files) =>
                TurnFinished.make({ turn, prompt, files })
              ),
        { concurrency: 4 }
      )
    }),
    viewFiles: Effect.fnUntraced(function* (runId, cwd, view) {
      const base = yield* baseOf(runId, cwd, view)
      if ('_tag' in base) {
        yield* Effect.logDebug('No base for a working-tree view', {
          runId,
          view: view._tag,
          result: base._tag
        })
        return base
      }
      const snapshot = yield* git.snapshot(cwd, [workingTreeRef(runId)], 'Working tree')
      const files = yield* git.changedFiles(cwd, base.commit, snapshot, { renames: true })
      yield* Effect.logDebug('Read a working-tree view', {
        runId,
        view: view._tag,
        files: files.length
      })
      const reading = `${base.commit}..${snapshot}`
      return ViewFiles.make(
        base.branch === undefined ? { files, reading } : { files, reading, baseBranch: base.branch }
      )
    }),
    fileDiff: Effect.fnUntraced(function* (runId, cwd, comparison, path, previousPath) {
      const revisions =
        comparison._tag === 'ViewComparison'
          ? comparison.reading.split('..')
          : yield* turnRevisions(runId, cwd, comparison.turn)
      const paths = (previousPath === undefined ? [path] : [previousPath, path]).map(
        (file) => `:(top,literal)${file}`
      )
      return yield* git.diff(cwd, { revisions, paths, renames: true })
    })
  }
}
