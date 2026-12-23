import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Path, Result, type Scope } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import {
  BranchVsBase,
  NoBaseBranch,
  NoCommits,
  NoTurns,
  SinceSessionStart,
  TurnComparison,
  TurnFinished,
  TurnOpen,
  Uncommitted,
  ViewComparison,
  type ViewFiles
} from './calls'
import { makeCheckpoints } from './checkpoints'

const RUN = 'aaaaaaaa-0000-4000-8000-000000000001'

const AUTHOR = { name: 'dia', email: 'dia@example.com' }

const committedRepo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* makeGit
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkpoints-' })
  yield* Effect.addFinalizer(() => git.stopFsmonitor(directory))
  const write = (file: string, content: string) =>
    fs.writeFileString(path.join(directory, file), content)
  yield* git.init(directory)
  yield* write('a.txt', 'one\n')
  yield* git.commitAll(directory, { message: 'init', author: AUTHOR })
  return { git, directory, write, checkpoints: makeCheckpoints(git) }
})

const gitIn = (directory: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.exitCode(ChildProcess.make('git', [...args]).pipe(ChildProcess.setCwd(directory)))
  )

const emptyRepo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const git = yield* makeGit
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkpoints-' })
  yield* Effect.addFinalizer(() => git.stopFsmonitor(directory))
  yield* git.init(directory)
  return { directory, checkpoints: makeCheckpoints(git) }
})

const filesOf = (result: ViewFiles | { readonly _tag: string }) => {
  assert.strictEqual(result._tag, 'ViewFiles')
  return result as ViewFiles
}

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('makeCheckpoints', { timeout: 30_000 }, () => {
  it.live('lists the files a turn changed, leaving the index, HEAD and status as they were', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, checkpoints } = yield* committedRepo
        const headBefore = yield* git.resolveCommit(directory, 'HEAD')
        yield* checkpoints.beginTurn(RUN, directory, 'Edit a')
        yield* write('a.txt', 'one\ntwo\n')
        yield* write('new.txt', 'x\n')
        const statusBefore = yield* git.status(directory)

        yield* checkpoints.endTurn(RUN, directory)

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [
          TurnFinished.make({
            turn: 1,
            prompt: 'Edit a',
            files: [
              { path: 'a.txt', status: 'modified', added: 1, deleted: 0, binary: false },
              { path: 'new.txt', status: 'added', added: 1, deleted: 0, binary: false }
            ]
          })
        ])
        assert.deepStrictEqual(yield* git.status(directory), statusBefore)
        assert.deepStrictEqual(yield* git.resolveCommit(directory, 'HEAD'), headBefore)
      })
    )
  )

  it.live('shows a turn with no end as open', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Edit a')
        yield* write('a.txt', 'two\n')

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [
          TurnOpen.make({ turn: 1, prompt: 'Edit a' })
        ])
      })
    )
  )

  it.live('ends an open turn where the next one starts', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'First')
        yield* write('a.txt', 'two\n')
        yield* checkpoints.beginTurn(RUN, directory, 'Second')
        yield* write('b.txt', 'b\n')

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [
          TurnFinished.make({
            turn: 1,
            prompt: 'First',
            files: [{ path: 'a.txt', status: 'modified', added: 1, deleted: 1, binary: false }]
          }),
          TurnOpen.make({ turn: 2, prompt: 'Second' })
        ])
      })
    )
  )

  it.live('replaces a turn end with a later one', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Edit')
        yield* write('a.txt', 'two\n')
        yield* checkpoints.endTurn(RUN, directory)
        yield* write('b.txt', 'b\n')
        yield* checkpoints.endTurn(RUN, directory)

        const [turn] = yield* checkpoints.turns(RUN, directory)
        assert.deepStrictEqual(
          turn?._tag === 'TurnFinished' ? turn.files.map((file) => file.path) : [],
          ['a.txt', 'b.txt']
        )
      })
    )
  )

  it.live('records no turn end for a run that has no turn', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo

        yield* checkpoints.endTurn(RUN, directory)

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [])
      })
    )
  )

  it.live('keeps the turns of each run apart', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Mine')
        yield* checkpoints.beginTurn('bbbbbbbb-0000-4000-8000-000000000002', directory, 'Theirs')

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [
          TurnOpen.make({ turn: 1, prompt: 'Mine' })
        ])
      })
    )
  )

  it.live('gives the patch of one file of a finished turn', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Edit')
        yield* write('a.txt', 'two\n')
        yield* write('b.txt', 'b\n')
        yield* checkpoints.endTurn(RUN, directory)

        const patch = yield* checkpoints.fileDiff(
          RUN,
          directory,
          TurnComparison.make({ turn: 1 }),
          'a.txt'
        )

        assert.include(patch, '-one\n+two\n')
        assert.notInclude(patch, 'b.txt')
      })
    )
  )

  it.live('lists a file a turn renamed as one change and gives the patch between its paths', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Rename')
        yield* gitIn(directory, ['mv', 'a.txt', 'b.txt'])
        yield* checkpoints.endTurn(RUN, directory)

        const [turn] = yield* checkpoints.turns(RUN, directory)
        const patch = yield* checkpoints.fileDiff(
          RUN,
          directory,
          TurnComparison.make({ turn: 1 }),
          'b.txt',
          'a.txt'
        )

        assert.deepStrictEqual(turn?._tag === 'TurnFinished' ? turn.files : [], [
          {
            path: 'b.txt',
            previousPath: 'a.txt',
            status: 'renamed',
            added: 0,
            deleted: 0,
            binary: false
          }
        ])
        assert.include(patch, 'rename from a.txt\nrename to b.txt\n')
      })
    )
  )

  it.live('lists a renamed file as one change in a working-tree view', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* gitIn(directory, ['mv', 'a.txt', 'b.txt'])

        const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({})))

        assert.deepStrictEqual(view.files, [
          {
            path: 'b.txt',
            previousPath: 'a.txt',
            status: 'renamed',
            added: 0,
            deleted: 0,
            binary: false
          }
        ])
      })
    )
  )

  it.live('refuses the patch of a turn that has not ended', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Edit')

        const result = yield* Effect.result(
          checkpoints.fileDiff(RUN, directory, TurnComparison.make({ turn: 1 }), 'a.txt')
        )

        assert.isTrue(Result.isFailure(result) && result.failure._tag === 'ChangesUnavailable')
      })
    )
  )

  it.live(
    'lists a modified tracked file and a new untracked file as uncommitted, leaving the index, HEAD and status as they were',
    () =>
      live(
        Effect.gen(function* () {
          const { git, directory, write, checkpoints } = yield* committedRepo
          yield* write('a.txt', 'one\ntwo\n')
          yield* write('new.txt', 'x\ny\n')
          const headBefore = yield* git.resolveCommit(directory, 'HEAD')
          const statusBefore = yield* git.status(directory)

          const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({})))

          assert.deepStrictEqual(view.files, [
            { path: 'a.txt', status: 'modified', added: 1, deleted: 0, binary: false },
            { path: 'new.txt', status: 'added', added: 2, deleted: 0, binary: false }
          ])
          assert.deepStrictEqual(yield* git.status(directory), statusBefore)
          assert.deepStrictEqual(yield* git.resolveCommit(directory, 'HEAD'), headBefore)
        })
      )
  )

  it.live('reports no commits for the uncommitted view of a repository without one', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* emptyRepo

        const result = yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({}))

        assert.deepStrictEqual(result, NoCommits.make({}))
      })
    )
  )

  it.live('reports no turns for the since-session-start view of a run without turns', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* write('a.txt', 'two\n')

        const result = yield* checkpoints.viewFiles(RUN, directory, SinceSessionStart.make({}))

        assert.deepStrictEqual(result, NoTurns.make({}))
      })
    )
  )

  it.live(
    'lists files changed since the first turn started, including edits after the last turn, but not edits before it',
    () =>
      live(
        Effect.gen(function* () {
          const { directory, write, checkpoints } = yield* committedRepo
          yield* write('before.txt', 'b\n')
          yield* checkpoints.beginTurn(RUN, directory, 'First')
          yield* write('a.txt', 'two\n')
          yield* checkpoints.endTurn(RUN, directory)
          yield* write('after.txt', 'c\n')

          const view = filesOf(
            yield* checkpoints.viewFiles(RUN, directory, SinceSessionStart.make({}))
          )

          assert.deepStrictEqual(
            view.files.map((file) => file.path),
            ['a.txt', 'after.txt']
          )
        })
      )
  )

  it.live('reports no base branch when origin HEAD, main and master are all missing', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* gitIn(directory, ['branch', '--quiet', '-m', 'trunk'])

        const result = yield* checkpoints.viewFiles(RUN, directory, BranchVsBase.make({}))

        assert.deepStrictEqual(result, NoBaseBranch.make({}))
      })
    )
  )

  it.live('reports no base branch on a branch with no commit yet beside main', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* gitIn(directory, ['branch', '--quiet', '-m', 'main'])
        yield* gitIn(directory, ['switch', '--quiet', '--orphan', 'fresh'])

        const result = yield* checkpoints.viewFiles(RUN, directory, BranchVsBase.make({}))

        assert.deepStrictEqual(result, NoBaseBranch.make({}))
      })
    )
  )

  it.live(
    'lists the branch commits and working tree edits against the fork point with main, not later main commits',
    () =>
      live(
        Effect.gen(function* () {
          const { git, directory, write, checkpoints } = yield* committedRepo
          yield* gitIn(directory, ['branch', '--quiet', '-m', 'main'])
          yield* gitIn(directory, ['switch', '--quiet', '-c', 'feature'])
          yield* write('feature.txt', 'f\n')
          yield* git.commitAll(directory, { message: 'feature', author: AUTHOR })
          yield* gitIn(directory, ['switch', '--quiet', 'main'])
          yield* write('main-only.txt', 'm\n')
          yield* git.commitAll(directory, { message: 'main', author: AUTHOR })
          yield* gitIn(directory, ['switch', '--quiet', 'feature'])
          yield* write('a.txt', 'two\n')

          const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, BranchVsBase.make({})))

          assert.deepStrictEqual(
            view.files.map((file) => file.path),
            ['a.txt', 'feature.txt']
          )
        })
      )
  )

  it.live('names the base branch a branch-vs-base reading compared against', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo
        yield* gitIn(directory, ['branch', '--quiet', '-m', 'main'])
        yield* gitIn(directory, ['switch', '--quiet', '-c', 'feature'])

        const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, BranchVsBase.make({})))

        assert.strictEqual(view.baseBranch, 'main')
      })
    )
  )

  it.live('names no base branch for an uncommitted reading', () =>
    live(
      Effect.gen(function* () {
        const { directory, checkpoints } = yield* committedRepo

        const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({})))

        assert.isFalse('baseBranch' in view)
      })
    )
  )

  it.live('does not list the working tree snapshot of a view as a turn', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'First')
        yield* write('a.txt', 'two\n')

        yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({}))

        assert.deepStrictEqual(yield* checkpoints.turns(RUN, directory), [
          TurnOpen.make({ turn: 1, prompt: 'First' })
        ])
      })
    )
  )

  it.live('shows the patch of an untracked file in a reading of a view', () =>
    live(
      Effect.gen(function* () {
        const { directory, write, checkpoints } = yield* committedRepo
        yield* write('new.txt', 'hello\n')
        const view = filesOf(yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({})))

        const patch = yield* checkpoints.fileDiff(
          RUN,
          directory,
          ViewComparison.make({ reading: view.reading }),
          'new.txt'
        )

        assert.include(patch, '+hello\n')
      })
    )
  )

  it.live(
    'keeps the patch of an earlier reading after the file changes, HEAD moves and the view is read again',
    () =>
      live(
        Effect.gen(function* () {
          const { git, directory, write, checkpoints } = yield* committedRepo
          yield* write('a.txt', 'first edit\n')
          const first = filesOf(yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({})))
          yield* write('a.txt', 'second edit\n')
          yield* git.commitAll(directory, { message: 'second', author: AUTHOR })
          yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({}))

          const patch = yield* checkpoints.fileDiff(
            RUN,
            directory,
            ViewComparison.make({ reading: first.reading }),
            'a.txt'
          )

          assert.include(patch, '-one\n+first edit\n')
        })
      )
  )
})

describe('makeCheckpoints forgetting', { timeout: 30_000 }, () => {
  const KEPT = 'bbbbbbbb-0000-4000-8000-000000000002'

  it.live('forgets only the runs not kept and leaves a ref that names no run folder', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Forgotten')
        yield* checkpoints.beginTurn(KEPT, directory, 'Kept')
        yield* git.snapshot(directory, ['refs/dia/checkpoints/stray'], 'Stray')

        yield* checkpoints.forgetAllExcept(directory, new Set([KEPT]))

        const names = (yield* git.refs(directory, 'refs/dia/checkpoints/')).map((ref) => ref.name)
        assert.deepStrictEqual(names, [
          `refs/dia/checkpoints/${KEPT}/1/start`,
          'refs/dia/checkpoints/stray'
        ])
      })
    )
  )

  it.live('forgets one run and keeps the others', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'Forgotten')
        yield* checkpoints.beginTurn(KEPT, directory, 'Kept')

        yield* checkpoints.forget(RUN, directory)

        const names = (yield* git.refs(directory, 'refs/dia/checkpoints/')).map((ref) => ref.name)
        assert.deepStrictEqual(names, [`refs/dia/checkpoints/${KEPT}/1/start`])
      })
    )
  )

  it.live("forgets one run's turns and keeps its working tree and the other runs", () =>
    live(
      Effect.gen(function* () {
        const { git, directory, checkpoints } = yield* committedRepo
        yield* checkpoints.beginTurn(RUN, directory, 'First')
        yield* checkpoints.endTurn(RUN, directory)
        yield* checkpoints.beginTurn(RUN, directory, 'Second')
        yield* checkpoints.beginTurn(KEPT, directory, 'Kept')
        yield* checkpoints.viewFiles(RUN, directory, Uncommitted.make({}))

        yield* checkpoints.forgetTurns(RUN, directory)

        const names = (yield* git.refs(directory, 'refs/dia/checkpoints/')).map((ref) => ref.name)
        assert.deepStrictEqual(names, [
          `refs/dia/checkpoints/${RUN}/working-tree`,
          `refs/dia/checkpoints/${KEPT}/1/start`
        ])
      })
    )
  )
})
