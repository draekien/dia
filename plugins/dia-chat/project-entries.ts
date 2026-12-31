import type { Git } from '@dia-plugin/dia-git/git'
import { Effect, FileSystem, Option, Path } from 'effect'
import type { ProjectEntry } from './calls'

/** The most entries `list` of {@link makeProjectEntries} returns for one directory. */
export const PROJECT_ENTRY_LIMIT = 20_000

const SKIPPED_SEGMENTS = new Set(['.git', 'node_modules'])

/**
 * The entries for `files`, the `/`-separated relative paths `Git.listFiles` returns: every
 * directory those paths lie in, then every file, each group in path order, at most `limit` in all.
 */
export const entriesFromFiles = (
  files: ReadonlyArray<string>,
  limit = PROJECT_ENTRY_LIMIT
): ReadonlyArray<ProjectEntry> => {
  const directories = new Set<string>()
  for (const file of files) {
    const segments = file.split('/')
    for (let depth = 1; depth < segments.length; depth++) {
      directories.add(segments.slice(0, depth).join('/'))
    }
  }
  const sorted = (paths: Iterable<string>) => [...paths].sort((a, b) => a.localeCompare(b))
  return [
    ...sorted(directories).map((path): ProjectEntry => ({ path, kind: 'directory' })),
    ...sorted(files).map((path): ProjectEntry => ({ path, kind: 'file' }))
  ].slice(0, limit)
}

/**
 * Builds the reader of the files and directories under a session's working directory for the `@`
 * path menu; requires the file system and path services. `git` is read on each call. `list(cwd)`
 * reads a git repository through it, so `.gitignore` applies; any other directory, and every
 * directory while `git` is `None` (`dia-git` is not loaded or is reloading), is walked one
 * directory at a time, skipping `.git`, `node_modules` and any entry it cannot read. It returns at
 * most {@link PROJECT_ENTRY_LIMIT} entries, and an empty list when `cwd` cannot be read. Each call
 * reads the directory again.
 */
export const makeProjectEntries = (git: Effect.Effect<Option.Option<Git>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const gitFiles = Effect.fnUntraced(function* (cwd: string) {
      const provided = yield* git
      return Option.isSome(provided) ? yield* provided.value.listFiles(cwd) : []
    })

    const entryAt = (cwd: string, relative: string) =>
      fs.stat(path.join(cwd, relative)).pipe(
        Effect.map(
          (info): ProjectEntry => ({
            path: relative,
            kind: info.type === 'Directory' ? 'directory' : 'file'
          })
        ),
        Effect.option
      )

    const walk = Effect.fn('ProjectEntries.walk')(function* (cwd: string) {
      const entries: Array<ProjectEntry> = []
      const pending = ['']
      while (pending.length > 0 && entries.length < PROJECT_ENTRY_LIMIT) {
        const directory = pending.shift() ?? ''
        const names = yield* fs
          .readDirectory(path.join(cwd, directory))
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))
        const children = names
          .filter((name) => !SKIPPED_SEGMENTS.has(name))
          .map((name) => (directory === '' ? name : `${directory}/${name}`))
        const read = yield* Effect.forEach(children, (child) => entryAt(cwd, child), {
          concurrency: 32
        })
        for (const entry of read) {
          if (Option.isNone(entry) || entries.length >= PROJECT_ENTRY_LIMIT) continue
          entries.push(entry.value)
          if (entry.value.kind === 'directory') pending.push(entry.value.path)
        }
      }
      return entries
    })

    const list = Effect.fn('ProjectEntries.list')(function* (cwd: string) {
      const entries = yield* gitFiles(cwd).pipe(
        Effect.flatMap((files) =>
          files.length > 0 ? Effect.succeed(entriesFromFiles(files)) : walk(cwd)
        ),
        Effect.catch((cause) =>
          Effect.logDebug('Walking a directory that git cannot list', { cwd, cause }).pipe(
            Effect.andThen(walk(cwd))
          )
        ),
        Effect.catch((cause) =>
          Effect.logWarning('Could not list the project entries', { cwd, cause }).pipe(
            Effect.as<ReadonlyArray<ProjectEntry>>([])
          )
        )
      )
      yield* Effect.logDebug('Listed the project entries', { cwd, count: entries.length })
      return entries
    })

    return { list }
  })
