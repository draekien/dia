import { GitError, TextMergeClean } from '@dia/plugin'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Option, Path, Result, type Scope } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { makeGit, redactUrlCredentials } from './git'

const TOKEN = ['ghp', 'Zq8Xw2Lm4Np6Rt0Vb3Hk7Jd9Sf1Gc5TyAbCd'].join('_')

const AUTHOR = { name: 'dia', email: 'dia@example.com' }

const TEN_LINES = Array.from({ length: 10 }, (_, index) => `line ${index + 1}\n`).join('')

const stage = (directory: string) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.exitCode(ChildProcess.make('git', ['add', '-A']).pipe(ChildProcess.setCwd(directory)))
  )

const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* makeGit
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-git-' })
  yield* Effect.addFinalizer(() => git.stopFsmonitor(directory))
  const write = (file: string, content: string) =>
    fs.writeFileString(path.join(directory, file), content)
  return { fs, path, git, directory, write }
})

const repo = Effect.gen(function* () {
  const context = yield* scratch
  yield* context.git.init(context.directory)
  return context
})

const committedRepo = Effect.gen(function* () {
  const context = yield* repo
  yield* context.write('a.txt', 'one\n')
  yield* context.git.commitAll(context.directory, { message: 'init', author: AUTHOR })
  return context
})

const gitIn = (directory: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.exitCode(ChildProcess.make('git', [...args]).pipe(ChildProcess.setCwd(directory)))
  )

const cloneOf = <C extends Effect.Success<typeof scratch>>(upstream: C) =>
  Effect.gen(function* () {
    const clone = `${upstream.directory}-clone`
    yield* gitIn(upstream.directory, ['clone', '--quiet', upstream.directory, clone])
    yield* Effect.addFinalizer(() =>
      upstream.git
        .stopFsmonitor(clone)
        .pipe(Effect.andThen(upstream.fs.remove(clone, { recursive: true })), Effect.ignore)
    )
    return { ...upstream, clone }
  })

const clonedRepo = Effect.flatMap(committedRepo, cloneOf)

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('makeGit', { timeout: 30_000 }, () => {
  it.live('resolves no commit in a repository without one, and the commit once made', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* repo
        const before = yield* git.resolveCommit(directory, 'HEAD')
        yield* write('a.txt', 'one\n')
        yield* git.commitAll(directory, { message: 'init', author: AUTHOR })

        const after = yield* git.resolveCommit(directory, 'HEAD')

        assert.isTrue(Option.isNone(before))
        assert.match(
          Option.getOrElse(after, () => ''),
          /^[0-9a-f]{40}$/
        )
      })
    )
  )

  it.live('tells an existing local branch from a missing one', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo
        const branch = Option.getOrElse(yield* git.currentBranch(directory), () => '')

        assert.deepStrictEqual(
          [yield* git.branchExists(directory, branch), yield* git.branchExists(directory, 'nope')],
          [true, false]
        )
      })
    )
  )

  it.live('reads no current branch on a detached HEAD', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo
        const head = Option.getOrElse(yield* git.resolveCommit(directory, 'HEAD'), () => '')
        yield* git.addWorktree(directory, `${directory}-detached`, head, { createBranch: false })
        yield* Effect.addFinalizer(() =>
          git
            .removeWorktree(directory, `${directory}-detached`, { force: true })
            .pipe(Effect.ignore)
        )

        assert.isTrue(Option.isNone(yield* git.currentBranch(`${directory}-detached`)))
      })
    )
  )

  it.live('reads no remote URL until one is set, then the URL it was replaced with', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* repo
        const before = yield* git.remoteUrl(directory, 'origin')
        yield* git.setRemoteUrl(directory, 'origin', 'https://example.com/first.git')
        yield* git.setRemoteUrl(directory, 'origin', 'https://example.com/second.git')

        assert.deepStrictEqual(
          [before, yield* git.remoteUrl(directory, 'origin')],
          [Option.none(), Option.some('https://example.com/second.git')]
        )
      })
    )
  )

  it.live('lists tracked and untracked files but not ignored ones', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        yield* write('.gitignore', 'secret.env\n')
        yield* write('secret.env', 'x')
        yield* write('new.txt', 'x')

        const files = yield* git.listFiles(directory)

        assert.deepStrictEqual([...files].sort(), ['.gitignore', 'a.txt', 'new.txt'])
      })
    )
  )

  it.live('fails to list the files of a directory outside any repository', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* scratch

        const result = yield* Effect.result(git.listFiles(directory))

        assert.isTrue(Result.isFailure(result) && result.failure instanceof GitError)
      })
    )
  )

  it.live('matches only the untracked, ignored files a patterns file names', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, path, write } = yield* committedRepo
        yield* write('.gitignore', '.env\nbuild.log\n')
        yield* write('.env', 'x')
        yield* write('build.log', 'x')
        yield* write('notes.txt', 'x')
        const patterns = path.join(directory, '.worktreeinclude')
        yield* write('.worktreeinclude', '.env\nnotes.txt\n')

        const files = yield* git.ignoredMatching(directory, patterns)

        assert.deepStrictEqual(files, ['.env'])
      })
    )
  )

  it.live('matches nothing when no ignored file matches the patterns', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, path, write } = yield* committedRepo
        yield* write('notes.txt', 'x')
        yield* write('.worktreeinclude', 'notes.txt\n')

        const files = yield* git.ignoredMatching(
          directory,
          path.join(directory, '.worktreeinclude')
        )

        assert.deepStrictEqual(files, [])
      })
    )
  )

  it.live('reports a modified, a deleted and an untracked file one entry each', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('b.txt', 'two')
        yield* git.commitAll(directory, { message: 'b', author: AUTHOR })
        yield* write('a.txt', 'changed')
        yield* fs.remove(path.join(directory, 'b.txt'))
        yield* write('c.txt', 'new')

        const entries = yield* git.status(directory)

        assert.deepStrictEqual(
          [...entries].sort((x, y) => x.path.localeCompare(y.path)),
          [
            { code: ' M', path: 'a.txt' },
            { code: ' D', path: 'b.txt' },
            { code: '??', path: 'c.txt' }
          ]
        )
      })
    )
  )

  it.live('commits only the given paths and leaves other staged and unstaged changes', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('a.txt', 'staged')
        yield* stage(directory)
        yield* fs.makeDirectory(path.join(directory, 'skills'))
        yield* write('skills/d.txt', 'new')
        yield* write('a.txt', 'staged then changed')
        yield* write('c.txt', 'untracked')

        yield* git.commitPaths(directory, ['skills/d.txt'], { message: 'skill', author: AUTHOR })

        assert.strictEqual(
          (yield* git.log(directory, ['-1', '--name-only', '--format=%s'])).trim(),
          'skill\n\nskills/d.txt'
        )
        const entries = yield* git.status(directory)
        assert.deepStrictEqual(
          [...entries].sort((x, y) => x.path.localeCompare(y.path)),
          [
            { code: 'MM', path: 'a.txt' },
            { code: '??', path: 'c.txt' }
          ]
        )
      })
    )
  )

  it.live('reports a staged rename as one entry under its new path', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* fs.rename(path.join(directory, 'a.txt'), path.join(directory, 'renamed.txt'))
        yield* stage(directory)

        const entries = yield* git.status(directory)

        assert.deepStrictEqual(entries, [{ code: 'R ', path: 'renamed.txt' }])
      })
    )
  )

  it.live('keeps credentials of a remote URL out of a GitError', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* scratch

        const result = yield* Effect.result(
          git.setRemoteUrl(directory, 'origin', `https://me:${TOKEN}@example.com/meta.git`)
        )

        assert.isTrue(Result.isFailure(result))
        if (Result.isFailure(result)) {
          assert.notInclude(JSON.stringify(result.failure.args), TOKEN)
          assert.notInclude(result.failure.message, TOKEN)
        }
      })
    )
  )

  it.live('stops no fsmonitor daemon outside a repository without failing', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* scratch

        yield* git.stopFsmonitor(directory)
      })
    )
  )

  it.live('snapshots modified and untracked files without changing the index or HEAD', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        yield* write('a.txt', 'one\ntwo\n')
        yield* write('new.txt', 'x\ny\n')
        const statusBefore = yield* git.status(directory)
        const headBefore = yield* git.resolveCommit(directory, 'HEAD')

        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after'), [
          { path: 'a.txt', status: 'modified', added: 1, deleted: 0, binary: false },
          { path: 'new.txt', status: 'added', added: 2, deleted: 0, binary: false }
        ])
        assert.deepStrictEqual(yield* git.status(directory), statusBefore)
        assert.deepStrictEqual(yield* git.resolveCommit(directory, 'HEAD'), headBefore)
      })
    )
  )

  it.live('leaves ignored files out of a snapshot', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        yield* write('.gitignore', 'secret.env\n')
        yield* write('secret.env', 'x\n')

        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        const files = yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after')
        assert.deepStrictEqual(
          files.map((file) => file.path),
          ['.gitignore']
        )
      })
    )
  )

  it.live('snapshots a repository that has no commit yet', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* repo
        yield* write('a.txt', 'one\n')
        yield* git.snapshot(directory, ['refs/dia/test/before'], 'before')
        yield* write('a.txt', 'two\n')
        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(
          yield* git.changedFiles(directory, 'refs/dia/test/before', 'refs/dia/test/after'),
          [{ path: 'a.txt', status: 'modified', added: 1, deleted: 1, binary: false }]
        )
      })
    )
  )

  it.live('reports a changed binary file with no line counts', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* fs.writeFile(path.join(directory, 'image.bin'), new Uint8Array([0, 1, 2, 0]))

        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after'), [
          { path: 'image.bin', status: 'added', added: 0, deleted: 0, binary: true }
        ])
      })
    )
  )

  it.live('reports a file the working tree no longer has as deleted', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* fs.remove(path.join(directory, 'a.txt'))

        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after'), [
          { path: 'a.txt', status: 'deleted', added: 0, deleted: 1, binary: false }
        ])
      })
    )
  )

  it.live('reports an edited rename, a pure move and a binary move as one change each', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('old name.txt', TEN_LINES)
        yield* write('kept.txt', 'kept\n')
        yield* fs.writeFile(path.join(directory, 'image.bin'), new Uint8Array([0, 1, 2, 0]))
        yield* git.commitAll(directory, { message: 'add', author: AUTHOR })
        yield* fs.makeDirectory(path.join(directory, 'lib'))
        yield* fs.remove(path.join(directory, 'old name.txt'))
        yield* write('new name.txt', TEN_LINES.replace('line 3', 'changed'))
        yield* fs.rename(path.join(directory, 'kept.txt'), path.join(directory, 'lib/kept.txt'))
        yield* fs.rename(path.join(directory, 'image.bin'), path.join(directory, 'lib/image.bin'))
        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        const files = yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after', {
          renames: true
        })

        assert.sameDeepMembers(
          [...files],
          [
            {
              path: 'new name.txt',
              previousPath: 'old name.txt',
              status: 'renamed',
              added: 1,
              deleted: 1,
              binary: false
            },
            {
              path: 'lib/kept.txt',
              previousPath: 'kept.txt',
              status: 'renamed',
              added: 0,
              deleted: 0,
              binary: false
            },
            {
              path: 'lib/image.bin',
              previousPath: 'image.bin',
              status: 'renamed',
              added: 0,
              deleted: 0,
              binary: true
            }
          ]
        )
      })
    )
  )

  it.live('reports a rename as a deletion and an addition unless renames are asked for', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* fs.rename(path.join(directory, 'a.txt'), path.join(directory, 'b.txt'))
        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(yield* git.changedFiles(directory, 'HEAD', 'refs/dia/test/after'), [
          { path: 'a.txt', status: 'deleted', added: 0, deleted: 1, binary: false },
          { path: 'b.txt', status: 'added', added: 1, deleted: 0, binary: false }
        ])
      })
    )
  )

  it.live('pairs the two paths of a rename in a patch when the repository turns renames off', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* gitIn(directory, ['config', 'diff.renames', 'false'])
        yield* fs.rename(path.join(directory, 'a.txt'), path.join(directory, 'b.txt'))
        yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        const patch = yield* git.diff(directory, {
          revisions: ['HEAD', 'refs/dia/test/after'],
          paths: ['a.txt', 'b.txt'],
          renames: true
        })

        assert.include(patch, 'rename from a.txt\nrename to b.txt\n')
        assert.notInclude(patch, 'deleted file mode')
      })
    )
  )

  it.live('points every given ref at the snapshot and lists only the refs under a prefix', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo
        yield* git.snapshot(directory, ['refs/dia/test/1/end', 'refs/dia/test/2/start'], 'Fix it')
        yield* git.snapshot(directory, ['refs/dia/other/1/start'], 'Elsewhere')

        const refs = yield* git.refs(directory, 'refs/dia/test/')

        const commit = Option.getOrElse(
          yield* git.resolveCommit(directory, 'refs/dia/test/2/start'),
          () => ''
        )
        assert.deepStrictEqual(refs, [
          { name: 'refs/dia/test/1/end', commit, subject: 'Fix it' },
          { name: 'refs/dia/test/2/start', commit, subject: 'Fix it' }
        ])
      })
    )
  )

  it.live('deletes exactly the named refs and keeps every other ref', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo
        yield* git.snapshot(
          directory,
          ['refs/dia/test/1/start', 'refs/dia/test/1/end', 'refs/dia/test/2/start'],
          'Fix it'
        )

        yield* git.deleteRefs(directory, ['refs/dia/test/1/start', 'refs/dia/test/2/start'])

        const names = (yield* git.refs(directory, 'refs/dia/test/')).map((ref) => ref.name)
        assert.deepStrictEqual(names, ['refs/dia/test/1/end'])
      })
    )
  )

  it.live('treats a ref that does not exist as deleted', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo
        yield* git.snapshot(directory, ['refs/dia/test/1/start'], 'Fix it')

        yield* git.deleteRefs(directory, ['refs/dia/test/1/start', 'refs/dia/test/9/start'])

        assert.deepStrictEqual(yield* git.refs(directory, 'refs/dia/test/'), [])
      })
    )
  )

  it.live('deletes no ref when one ref of the batch cannot be deleted', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, fs, path } = yield* committedRepo
        yield* git.snapshot(directory, ['refs/dia/test/1/start', 'refs/dia/test/2/start'], 'Fix it')
        yield* fs.writeFileString(
          path.join(directory, '.git', 'refs', 'dia', 'test', '2', 'start.lock'),
          ''
        )

        const result = yield* Effect.result(
          git.deleteRefs(directory, ['refs/dia/test/1/start', 'refs/dia/test/2/start'])
        )

        assert.isTrue(Result.isFailure(result))
        const names = (yield* git.refs(directory, 'refs/dia/test/')).map((ref) => ref.name)
        assert.deepStrictEqual(names, ['refs/dia/test/1/start', 'refs/dia/test/2/start'])
      })
    )
  )

  it.live('reads the branch the remote HEAD names, short form', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, clone } = yield* clonedRepo
        const upstreamBranch = Option.getOrElse(yield* git.currentBranch(directory), () => '')

        const head = yield* git.remoteHead(clone, 'origin')

        assert.deepStrictEqual(head, Option.some(`origin/${upstreamBranch}`))
      })
    )
  )

  it.live('reads no remote HEAD in a repository without that remote', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo

        assert.isTrue(Option.isNone(yield* git.remoteHead(directory, 'origin')))
      })
    )
  )

  describe('createMissingRemoteHead', () => {
    const withoutRemoteHead = Effect.gen(function* () {
      const context = yield* clonedRepo
      const branch = Option.getOrElse(yield* context.git.currentBranch(context.directory), () => '')
      yield* gitIn(context.clone, ['remote', 'set-head', 'origin', '--delete'])
      return { ...context, branch }
    })

    it.live('creates origin/HEAD from the remote when it is not set', () =>
      live(
        Effect.gen(function* () {
          const { git, clone, branch } = yield* withoutRemoteHead

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.deepStrictEqual(
            yield* git.remoteHead(clone, 'origin'),
            Option.some(`origin/${branch}`)
          )
        })
      )
    )

    it.live('creates nothing when remote.origin.followRemoteHEAD is never', () =>
      live(
        Effect.gen(function* () {
          const { git, clone } = yield* withoutRemoteHead
          yield* gitIn(clone, ['config', 'remote.origin.followRemoteHEAD', 'never'])

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.isTrue(Option.isNone(yield* git.remoteHead(clone, 'origin')))
        })
      )
    )

    it.live('creates nothing when fetch.followRemoteHEAD is never and the remote sets none', () =>
      live(
        Effect.gen(function* () {
          const { git, clone } = yield* withoutRemoteHead
          yield* gitIn(clone, ['config', 'fetch.followRemoteHEAD', 'never'])

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.isTrue(Option.isNone(yield* git.remoteHead(clone, 'origin')))
        })
      )
    )

    it.live('follows remote.origin.followRemoteHEAD over fetch.followRemoteHEAD', () =>
      live(
        Effect.gen(function* () {
          const { git, clone, branch } = yield* withoutRemoteHead
          yield* gitIn(clone, ['config', 'fetch.followRemoteHEAD', 'never'])
          yield* gitIn(clone, ['config', 'remote.origin.followRemoteHEAD', 'create'])

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.deepStrictEqual(
            yield* git.remoteHead(clone, 'origin'),
            Option.some(`origin/${branch}`)
          )
        })
      )
    )

    it.live('leaves an origin/HEAD that names a deleted branch unchanged', () =>
      live(
        Effect.gen(function* () {
          const { git, directory, clone } = yield* clonedRepo
          const branch = Option.getOrElse(yield* git.currentBranch(directory), () => '')
          yield* gitIn(directory, ['branch', '-m', branch, 'renamed'])
          yield* gitIn(clone, ['fetch', '--quiet', '--prune', 'origin'])

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.deepStrictEqual(
            yield* git.remoteHead(clone, 'origin'),
            Option.some(`origin/${branch}`)
          )
          assert.isTrue(Option.isNone(yield* git.resolveCommit(clone, `origin/${branch}`)))
        })
      )
    )

    it.live('creates nothing, without failing, when the remote has no HEAD branch', () =>
      live(
        Effect.gen(function* () {
          const upstream = yield* scratch
          yield* gitIn(upstream.directory, ['init', '--quiet', '--bare'])
          const { git, clone } = yield* cloneOf(upstream)

          yield* git.createMissingRemoteHead(clone, 'origin')

          assert.isTrue(Option.isNone(yield* git.remoteHead(clone, 'origin')))
        })
      )
    )
  })

  const upstreamAhead = Effect.gen(function* () {
    const context = yield* clonedRepo
    const branch = Option.getOrElse(yield* context.git.currentBranch(context.directory), () => '')
    yield* context.write('b.txt', 'upstream\n')
    yield* context.git.commitAll(context.directory, { message: 'upstream', author: AUTHOR })
    yield* context.git.fetch(context.clone, 'origin')
    return { ...context, remoteBranch: `origin/${branch}` }
  })

  it.live('fast-forwards the checked-out branch to a commit that contains it', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, clone, remoteBranch } = yield* upstreamAhead

        yield* git.fastForward(clone, remoteBranch)

        assert.deepStrictEqual(
          yield* git.resolveCommit(clone, 'HEAD'),
          yield* git.resolveCommit(directory, 'HEAD')
        )
      })
    )
  )

  it.live('refuses to fast-forward a branch with a commit the target lacks', () =>
    live(
      Effect.gen(function* () {
        const { fs, path, git, clone, remoteBranch } = yield* upstreamAhead
        yield* fs.writeFileString(path.join(clone, 'local.txt'), 'local\n')
        yield* git.commitAll(clone, { message: 'local', author: AUTHOR })
        const before = yield* git.resolveCommit(clone, 'HEAD')

        const result = yield* Effect.result(git.fastForward(clone, remoteBranch))

        assert.isTrue(Result.isFailure(result))
        assert.deepStrictEqual(yield* git.resolveCommit(clone, 'HEAD'), before)
      })
    )
  )

  it.live('refuses to fast-forward over an untracked file and leaves it as it was', () =>
    live(
      Effect.gen(function* () {
        const { fs, path, git, clone, remoteBranch } = yield* upstreamAhead
        const untracked = path.join(clone, 'b.txt')
        yield* fs.writeFileString(untracked, 'mine\n')
        const before = yield* git.resolveCommit(clone, 'HEAD')

        const result = yield* Effect.result(git.fastForward(clone, remoteBranch))

        assert.isTrue(Result.isFailure(result))
        assert.deepStrictEqual(yield* git.resolveCommit(clone, 'HEAD'), before)
        assert.strictEqual(yield* fs.readFileString(untracked), 'mine\n')
      })
    )
  )

  it.live('returns the commit a snapshot points its refs at', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        yield* write('a.txt', 'two\n')

        const commit = yield* git.snapshot(directory, ['refs/dia/test/after'], 'after')

        assert.deepStrictEqual(
          yield* git.resolveCommit(directory, 'refs/dia/test/after'),
          Option.some(commit)
        )
      })
    )
  )

  it.live('reads the commit two branches forked from as their merge base', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        const trunk = Option.getOrElse(yield* git.currentBranch(directory), () => '')
        const fork = Option.getOrElse(yield* git.resolveCommit(directory, 'HEAD'), () => '')
        yield* gitIn(directory, ['switch', '--quiet', '-c', 'feature'])
        yield* write('feature.txt', 'f\n')
        yield* git.commitAll(directory, { message: 'feature', author: AUTHOR })
        yield* gitIn(directory, ['switch', '--quiet', trunk])
        yield* write('trunk.txt', 't\n')
        yield* git.commitAll(directory, { message: 'trunk', author: AUTHOR })

        const base = yield* git.mergeBase(directory, 'feature', trunk)

        assert.deepStrictEqual(base, Option.some(fork))
      })
    )
  )

  it.live('reads no merge base for two branches with unrelated histories', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        const trunk = Option.getOrElse(yield* git.currentBranch(directory), () => '')
        yield* gitIn(directory, ['switch', '--quiet', '--orphan', 'unrelated'])
        yield* write('b.txt', 'b\n')
        yield* git.commitAll(directory, { message: 'unrelated root', author: AUTHOR })

        const base = yield* git.mergeBase(directory, 'unrelated', trunk)

        assert.isTrue(Option.isNone(base))
      })
    )
  )

  it.live('switches to a branch that exists only on the remote, tracking it', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, clone } = yield* clonedRepo
        yield* gitIn(directory, ['branch', 'feature'])
        yield* git.fetch(clone, 'origin')

        yield* git.switchBranch(clone, 'feature')

        assert.deepStrictEqual(yield* git.currentBranch(clone), Option.some('feature'))
        assert.isTrue(yield* git.branchExists(clone, 'feature'))
      })
    )
  )

  it.live('refuses a switch that would overwrite uncommitted changes and stays on the branch', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        const start = Option.getOrElse(yield* git.currentBranch(directory), () => '')
        yield* gitIn(directory, ['switch', '--quiet', '-c', 'other'])
        yield* write('a.txt', 'two\n')
        yield* git.commitAll(directory, { message: 'two', author: AUTHOR })
        yield* gitIn(directory, ['switch', '--quiet', start])
        yield* write('a.txt', 'three\n')

        const result = yield* Effect.result(git.switchBranch(directory, 'other'))

        assert.isTrue(Result.isFailure(result))
        assert.deepStrictEqual(yield* git.currentBranch(directory), Option.some(start))
      })
    )
  )

  it.live('starts a new worktree branch from the start point instead of HEAD', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write } = yield* committedRepo
        const first = Option.getOrElse(yield* git.resolveCommit(directory, 'HEAD'), () => '')
        yield* gitIn(directory, ['branch', 'base'])
        yield* write('a.txt', 'two\n')
        yield* git.commitAll(directory, { message: 'two', author: AUTHOR })
        const worktree = `${directory}-from-base`
        yield* Effect.addFinalizer(() =>
          git.removeWorktree(directory, worktree, { force: true }).pipe(Effect.ignore)
        )

        yield* git.addWorktree(directory, worktree, 'dia/from-base', {
          createBranch: true,
          startPoint: 'base'
        })

        assert.deepStrictEqual(yield* git.resolveCommit(worktree, 'HEAD'), Option.some(first))
      })
    )
  )
})

describe('redactUrlCredentials', () => {
  it('replaces the password in every URL of a message and keeps the user name', () => {
    assert.strictEqual(
      redactUrlCredentials(
        "fatal: unable to access 'https://me:tok3n@host/a.git/': and ssh://git@host/b.git"
      ),
      "fatal: unable to access 'https://me:***@host/a.git/': and ssh://git@host/b.git"
    )
  })

  it('replaces a token used as the user name of an https URL', () => {
    assert.strictEqual(
      redactUrlCredentials(`remote: https://${TOKEN}@github.com/me/meta.git`),
      'remote: https://***@github.com/me/meta.git'
    )
  })
})

describe('makeGit revert and merge', { timeout: 30_000 }, () => {
  it.live('reverts several commits in one commit that restores the earlier content', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('a.txt', 'two\n')
        yield* git.commitAll(directory, { message: 'two', author: AUTHOR })
        const two = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))
        yield* write('b.txt', 'new\n')
        yield* git.commitAll(directory, { message: 'add b', author: AUTHOR })
        const addB = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))

        const result = yield* git.revert(directory, [addB, two], {
          message: 'Revert 2 commits',
          author: AUTHOR
        })

        assert.strictEqual(result._tag, 'Reverted')
        assert.strictEqual(
          result._tag === 'Reverted' ? result.commit : '',
          Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))
        )
        assert.strictEqual(
          (yield* fs.readFileString(path.join(directory, 'a.txt'))).replaceAll('\r\n', '\n'),
          'one\n'
        )
        assert.isFalse(yield* fs.exists(path.join(directory, 'b.txt')))
        assert.strictEqual(
          (yield* git.log(directory, ['-1', '--format=%s'])).trim(),
          'Revert 2 commits'
        )
      })
    )
  )

  it.live('aborts a revert that conflicts and leaves HEAD and the working tree unchanged', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('a.txt', 'two\n')
        yield* git.commitAll(directory, { message: 'two', author: AUTHOR })
        const two = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))
        yield* write('a.txt', 'three\n')
        yield* git.commitAll(directory, { message: 'three', author: AUTHOR })
        const before = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))

        const result = yield* git.revert(directory, [two], { message: 'Revert', author: AUTHOR })

        assert.strictEqual(result._tag, 'RevertConflict')
        assert.strictEqual(Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD')), before)
        assert.deepStrictEqual(yield* git.status(directory), [])
        assert.strictEqual(
          (yield* fs.readFileString(path.join(directory, 'a.txt'))).replaceAll('\r\n', '\n'),
          'three\n'
        )
      })
    )
  )

  it.live('fails a revert that uncommitted changes would overwrite, keeping the changes', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        yield* write('a.txt', 'two\n')
        yield* git.commitAll(directory, { message: 'two', author: AUTHOR })
        const two = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))
        yield* write('a.txt', 'edited\n')

        const result = yield* git
          .revert(directory, [two], { message: 'Revert', author: AUTHOR })
          .pipe(Effect.result)

        assert.isTrue(Result.isFailure(result))
        assert.strictEqual(
          (yield* fs.readFileString(path.join(directory, 'a.txt'))).replaceAll('\r\n', '\n'),
          'edited\n'
        )
      })
    )
  )

  it.live('merges a branch with a merge commit even when a fast forward is possible', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        const main = Option.getOrThrow(yield* git.currentBranch(directory))
        yield* gitIn(directory, ['switch', '--quiet', '-c', 'feature'])
        yield* write('b.txt', 'feature\n')
        yield* git.commitAll(directory, { message: 'feature', author: AUTHOR })
        yield* git.switchBranch(directory, main)

        const result = yield* git.merge(directory, 'feature', {
          message: 'Merge feature',
          author: AUTHOR
        })

        assert.strictEqual(result._tag, 'Merged')
        const parents = (yield* git.log(directory, ['-1', '--format=%P'])).trim().split(' ')
        assert.strictEqual(parents.length, 2)
        assert.strictEqual(
          (yield* fs.readFileString(path.join(directory, 'b.txt'))).replaceAll('\r\n', '\n'),
          'feature\n'
        )
        assert.strictEqual(
          (yield* git.log(directory, ['-1', '--format=%s'])).trim(),
          'Merge feature'
        )
      })
    )
  )

  it.live('aborts a merge that conflicts and leaves HEAD and the working tree unchanged', () =>
    live(
      Effect.gen(function* () {
        const { git, directory, write, fs, path } = yield* committedRepo
        const main = Option.getOrThrow(yield* git.currentBranch(directory))
        yield* gitIn(directory, ['switch', '--quiet', '-c', 'feature'])
        yield* write('a.txt', 'feature\n')
        yield* git.commitAll(directory, { message: 'feature', author: AUTHOR })
        yield* git.switchBranch(directory, main)
        yield* write('a.txt', 'main\n')
        yield* git.commitAll(directory, { message: 'main', author: AUTHOR })
        const before = Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD'))

        const result = yield* git.merge(directory, 'feature', { message: 'Merge', author: AUTHOR })

        assert.strictEqual(result._tag, 'MergeConflict')
        assert.include(result._tag === 'MergeConflict' ? result.message : '', 'a.txt')
        assert.strictEqual(Option.getOrThrow(yield* git.resolveCommit(directory, 'HEAD')), before)
        assert.deepStrictEqual(yield* git.status(directory), [])
        assert.strictEqual(
          (yield* fs.readFileString(path.join(directory, 'a.txt'))).replaceAll('\r\n', '\n'),
          'main\n'
        )
      })
    )
  )
})

const lines = (count: number, changes: Record<number, string> = {}) =>
  Array.from({ length: count }, (_, index) => changes[index] ?? `line ${index}`)
    .map((line) => `${line}\n`)
    .join('')

describe('makeGit mergeText and fileAt', { timeout: 30_000 }, () => {
  it.live('merges edits to different lines into one text with both edits', () =>
    live(
      Effect.gen(function* () {
        const git = yield* makeGit

        const merge = yield* git.mergeText({
          base: lines(12),
          ours: lines(12, { 1: 'ours' }),
          theirs: lines(12, { 10: 'theirs' })
        })

        assert.deepStrictEqual(
          merge,
          TextMergeClean.make({ text: lines(12, { 1: 'ours', 10: 'theirs' }) })
        )
      })
    )
  )

  it.live('reports one conflict when both sides edit the same line', () =>
    live(
      Effect.gen(function* () {
        const git = yield* makeGit

        const merge = yield* git.mergeText({
          base: lines(3),
          ours: lines(3, { 1: 'ours' }),
          theirs: lines(3, { 1: 'theirs' })
        })

        assert.strictEqual(merge._tag, 'TextMergeConflicted')
        assert.strictEqual(merge._tag === 'TextMergeConflicted' ? merge.conflicts : 0, 1)
        assert.include(merge.text, '<<<<<<< ours\nours\n=======\ntheirs\n>>>>>>> theirs\n')
      })
    )
  )

  it.live('counts each conflicting hunk separately', () =>
    live(
      Effect.gen(function* () {
        const git = yield* makeGit

        const merge = yield* git.mergeText({
          base: lines(20),
          ours: lines(20, { 1: 'ours', 18: 'ours' }),
          theirs: lines(20, { 1: 'theirs', 18: 'theirs' })
        })

        assert.strictEqual(merge._tag === 'TextMergeConflicted' ? merge.conflicts : 0, 2)
      })
    )
  )

  it.live('returns a file as committed', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo

        const file = yield* git.fileAt(directory, 'HEAD', 'a.txt')

        assert.deepStrictEqual(file, Option.some('one\n'))
      })
    )
  )

  it.live('returns None for a path the commit does not hold', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo

        const file = yield* git.fileAt(directory, 'HEAD', 'missing.txt')

        assert.isTrue(Option.isNone(file))
      })
    )
  )

  it.live('fails with GitError for a revision that names no commit', () =>
    live(
      Effect.gen(function* () {
        const { git, directory } = yield* committedRepo

        const result = yield* Effect.result(git.fileAt(directory, 'no-such-branch', 'a.txt'))

        assert.isTrue(Result.isFailure(result))
        assert.instanceOf(Result.isFailure(result) ? result.failure : undefined, GitError)
      })
    )
  )
})
