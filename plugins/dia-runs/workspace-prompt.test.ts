import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Option } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { readWorkspacePrompt } from './workspace-prompt'

const git = Effect.fnUntraced(function* (cwd: string, ...args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const output = yield* spawner.string(
    ChildProcess.make('git', ['-c', 'user.name=dia', '-c', 'user.email=dia@example.com', ...args], {
      cwd
    })
  )
  return output.trim()
})

const temporaryDirectory = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: 'dia-workspace-' })
)

const repositoryWithWorktree = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const root = yield* temporaryDirectory
  const project = `${root}/project`
  const worktree = `${root}/worktree`
  yield* fs.makeDirectory(`${project}/packages`, { recursive: true })
  yield* git(project, 'init', '-q')
  yield* git(project, 'commit', '-q', '--allow-empty', '-m', 'init')
  yield* git(project, 'worktree', 'add', '-q', worktree)
  return { project, worktree, mainCheckout: yield* git(project, 'rev-parse', '--show-toplevel') }
})

const promptFor = (directory: string) =>
  Effect.flatMap(makeGit, (diaGit) => readWorkspacePrompt(Option.some(diaGit), directory))

const mainLine = (directory: string) =>
  `You are working in the main checkout of this project at ${directory}.`

describe('workspace prompt', { timeout: 30_000 }, () => {
  it.live('names the main checkout', () =>
    Effect.gen(function* () {
      const { project } = yield* repositoryWithWorktree

      assert.strictEqual(yield* promptFor(project), mainLine(project))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('treats a folder inside the main checkout as the main checkout', () =>
    Effect.gen(function* () {
      const { project } = yield* repositoryWithWorktree

      assert.strictEqual(yield* promptFor(`${project}/packages`), mainLine(`${project}/packages`))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('warns about parallel threads in a worktree and names its main checkout', () =>
    Effect.gen(function* () {
      const { worktree, mainCheckout } = yield* repositoryWithWorktree

      assert.strictEqual(
        yield* promptFor(worktree),
        `You are working in a git worktree at ${worktree}, made from the main checkout at ${mainCheckout}. Other threads may be working on this project in parallel, each with its own dev servers, so do not assume a running process or a port in use is yours.`
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('names no main checkout for a worktree of a bare repository', () =>
    Effect.gen(function* () {
      const { project } = yield* repositoryWithWorktree
      const root = yield* temporaryDirectory
      const worktree = `${root}/worktree`
      yield* git(root, 'clone', '-q', '--bare', project, `${root}/bare.git`)
      yield* git(`${root}/bare.git`, 'worktree', 'add', '-q', worktree)

      assert.strictEqual(
        yield* promptFor(worktree),
        `You are working in a git worktree at ${worktree}. Other threads may be working on this project in parallel, each with its own dev servers, so do not assume a running process or a port in use is yours.`
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('says nothing for a folder that is not in a git repository', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* promptFor(yield* temporaryDirectory), '')
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('says nothing while git operations are not loaded', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* readWorkspacePrompt(Option.none(), '/repo'), '')
    })
  )

  it.live('says nothing for a directory that does not exist', () =>
    Effect.gen(function* () {
      const missing = `${yield* temporaryDirectory}/missing`

      assert.strictEqual(yield* promptFor(missing), '')
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
