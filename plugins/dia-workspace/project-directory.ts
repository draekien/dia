import { directoryKey } from '@dia/plugin'
import { Effect, FileSystem, Path } from 'effect'
import type { Project, ProjectId } from './workspace'

/**
 * The {@link Project} for `directory` as it is on disk now: its key, its base name as display
 * name, and whether it is a git repo or worktree (it has a `.git` entry). A directory that does
 * not exist gives `isGitRepo: false`; check existence first where that must be refused.
 */
export const probeProject = Effect.fn('probeProject')(function* (
  projectId: ProjectId,
  directory: string
) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const isGitRepo = yield* fs
    .exists(path.join(directory, '.git'))
    .pipe(Effect.orElseSucceed(() => false))
  const project: Project = {
    projectId,
    directory,
    directoryKey: yield* directoryKey(directory),
    displayName: path.basename(path.resolve(directory)),
    isGitRepo
  }
  yield* Effect.logDebug('Probed project directory', { directory, isGitRepo })
  return project
})
