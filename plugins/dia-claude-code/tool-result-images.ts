import { isAbsolutePath, isImagePath } from '@dia/plugin'
import { Predicate } from 'effect'

type ToolResultContent =
  | string
  | ReadonlyArray<{ readonly type: string; readonly text?: string }>
  | undefined

const SOURCE_PATTERN = /\[Image: source: ([^\]\r\n]+)\]/g

const namedSources = (
  blocks: ReadonlyArray<{ readonly type: string; readonly text?: string }>
): ReadonlyArray<string> =>
  blocks.flatMap((block) =>
    block.type === 'text' && block.text !== undefined
      ? Array.from(block.text.matchAll(SOURCE_PATTERN), (match) => match[1].trim())
      : []
  )

const isShownImage = (path: string): boolean => isAbsolutePath(path) && isImagePath(path)

/**
 * The paths of the image files a tool result showed; empty when it showed none or does not name
 * them. Only absolute paths that `isImagePath` accepts are returned, each once. Pass the call's
 * tool name and input and the `tool_result` block's `content`.
 */
export const toolResultImagePaths = (
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  content: ToolResultContent
): ReadonlyArray<string> => {
  if (content === undefined || typeof content === 'string') return []
  if (!content.some((block) => block.type === 'image')) return []
  if (toolName === 'Read') {
    return Predicate.isString(input.file_path) && isShownImage(input.file_path)
      ? [input.file_path]
      : []
  }
  return [...new Set(namedSources(content).filter(isShownImage))]
}
