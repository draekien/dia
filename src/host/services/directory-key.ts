import { Effect, Path } from 'effect'

/**
 * The key two spellings of one directory share, for comparing directories: the resolved absolute
 * path, without a trailing separator, lower-cased where paths use `\` (Windows, whose file system
 * ignores case). Compute it in the Host.
 */
export const directoryKey = Effect.fnUntraced(function* (directory: string) {
  const path = yield* Path.Path
  const resolved = path.resolve(directory)
  return path.sep === '\\' ? resolved.toLowerCase() : resolved
})
