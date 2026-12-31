import type { Git } from '@dia-plugin/dia-git/git'
import { makeGit } from '@dia-plugin/dia-git/git'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Option, Path } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import type { ProjectEntry } from './calls'
import { entriesFromFiles, makeProjectEntries } from './project-entries'

describe('entriesFromFiles', () => {
  it('lists every directory the files lie in before the files, each in path order', () => {
    assert.deepStrictEqual(entriesFromFiles(['src/b.ts', 'README.md', 'src/lib/a.ts']), [
      { path: 'src', kind: 'directory' },
      { path: 'src/lib', kind: 'directory' },
      { path: 'README.md', kind: 'file' },
      { path: 'src/b.ts', kind: 'file' },
      { path: 'src/lib/a.ts', kind: 'file' }
    ])
  })

  it('stops at the limit', () => {
    assert.strictEqual(entriesFromFiles(['a/1', 'a/2', 'a/3'], 2).length, 2)
  })

  it('lists nothing for no files', () => {
    assert.deepStrictEqual(entriesFromFiles([]), [])
  })
})

type GitProvider = 'provided' | 'not loaded' | 'failing'

const gitOf = Effect.fnUntraced(function* (provider: GitProvider) {
  if (provider === 'not loaded') return Option.none<Git>()
  const git = yield* makeGit
  return Option.some<Git>(
    provider === 'provided' ? git : { ...git, listFiles: (cwd) => git.listFiles(`${cwd}/missing`) }
  )
})

const list = Effect.fnUntraced(function* (provider: GitProvider, cwd: string) {
  const projectEntries = yield* makeProjectEntries(
    gitOf(provider).pipe(Effect.provide(NodeServices.layer))
  )
  return yield* projectEntries.list(cwd)
})

const sorted = (entries: ReadonlyArray<ProjectEntry>) =>
  [...entries].sort((a, b) => a.path.localeCompare(b.path))

const repoWithIgnoredFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-entries-git-' })
  yield* spawner.exitCode(ChildProcess.make('git', ['init', '-q']).pipe(ChildProcess.setCwd(root)))
  yield* Effect.addFinalizer(() =>
    spawner
      .exitCode(
        ChildProcess.make('git', ['fsmonitor--daemon', 'stop']).pipe(ChildProcess.setCwd(root))
      )
      .pipe(Effect.ignore)
  )
  yield* fs.writeFileString(path.join(root, '.gitignore'), 'secret.env\n')
  yield* fs.writeFileString(path.join(root, 'secret.env'), '')
  yield* fs.writeFileString(path.join(root, 'a.ts'), '')
  return root
})

const ALL_FILES = [
  { path: '.gitignore', kind: 'file' },
  { path: 'a.ts', kind: 'file' },
  { path: 'secret.env', kind: 'file' }
]

describe('makeProjectEntries', () => {
  it.effect('lists a git repository through dia-git, leaving out ignored files', () =>
    Effect.gen(function* () {
      const root = yield* repoWithIgnoredFile

      const entries = yield* list('provided', root)

      assert.deepStrictEqual(
        sorted(entries),
        ALL_FILES.filter((entry) => entry.path !== 'secret.env')
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect('walks a git repository while dia-git is not loaded', () =>
    Effect.gen(function* () {
      const root = yield* repoWithIgnoredFile

      const entries = yield* list('not loaded', root)

      assert.deepStrictEqual(sorted(entries), ALL_FILES)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect('walks a git repository that git fails to list', () =>
    Effect.gen(function* () {
      const root = yield* repoWithIgnoredFile

      const entries = yield* list('failing', root)

      assert.deepStrictEqual(sorted(entries), ALL_FILES)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect('walks a directory outside git, skipping node_modules', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-entries-' })
      yield* fs.makeDirectory(path.join(root, 'src'))
      yield* fs.makeDirectory(path.join(root, 'node_modules', 'pkg'), { recursive: true })
      yield* fs.writeFileString(path.join(root, 'src', 'a.ts'), '')
      yield* fs.writeFileString(path.join(root, 'node_modules', 'pkg', 'index.js'), '')

      const entries = yield* list('provided', root)

      assert.deepStrictEqual(sorted(entries), [
        { path: 'src', kind: 'directory' },
        { path: 'src/a.ts', kind: 'file' }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect('lists nothing for a directory that does not exist', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-entries-' })
      const entries = yield* list('provided', path.join(root, 'missing'))
      assert.deepStrictEqual(entries, [])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
