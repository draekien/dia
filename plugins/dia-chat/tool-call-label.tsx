import { cn } from '@dia/renderer-plugin'
import type { ToolCallPart } from '@shared/domain/pane-chat'
import { formatMegabytes } from '@shared/plugin/manifest'

/**
 * Returns the final path segment of a filesystem path, tolerating either
 * separator and a trailing one. Use to render a compact directory/file label.
 */
export function dirName(path: string): string {
  const normalized = path.replace(/[/\\]+$/, '')
  const lastSeparator = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return lastSeparator === -1 ? normalized : normalized.slice(lastSeparator + 1)
}

const summaryKeys = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'prompt'] as const

/**
 * Picks the most representative single-line summary of a tool call's input for
 * a compact status row (the first recognised key: command, path, pattern, …),
 * shortening paths to their final segment. Pass a parsed tool-input record;
 * returns `undefined` when nothing summarisable is present.
 */
export function toolInputSummary(input: Record<string, unknown> | undefined): string | undefined {
  if (input === undefined) return undefined
  for (const key of summaryKeys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim() !== '') {
      return key === 'file_path' || key === 'path' ? dirName(value) : value
    }
  }
  return undefined
}

/**
 * Renders a tool call's `output` as displayable text — strings verbatim,
 * anything else pretty-printed JSON — returning `undefined` when there is no
 * output to show. Use to decide whether to render an output disclosure.
 */
export function formatToolOutput(output: unknown): string | undefined {
  if (output === undefined || output === null) return undefined
  if (typeof output === 'string') return output === '' ? undefined : output
  try {
    return JSON.stringify(output, null, 2)
  } catch {
    return undefined
  }
}

/**
 * The size of a streaming tool input as dia shows it: `999 B` under 1,000 bytes, `10.7 KB`
 * (decimal kilobytes, one decimal) under 999,950, else `1.2 MB` (decimal megabytes, one decimal).
 */
export function formatInputSize(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`
  if (bytes < 999_950) return `${(bytes / 1_000).toFixed(1)} KB`
  return formatMegabytes(bytes)
}

const receivingInput = (part: ToolCallPart): string | undefined =>
  part.state === 'running' && part.input === undefined && part.inputBytes !== undefined
    ? `receiving input, ${formatInputSize(part.inputBytes)}`
    : undefined

/**
 * A tool call's name, then the most telling part of its input, truncated with its full text as a
 * `title`. While a running call's input is still streaming, the size received so far
 * (`receiving input, 10.7 KB`) takes the input's place. Render it inside a flex row.
 */
export function ToolCallLabel({ part }: { part: ToolCallPart }): React.JSX.Element {
  const receiving = receivingInput(part)
  const summary = receiving ?? toolInputSummary(part.input)
  return (
    <>
      <span className="shrink-0 text-foreground/90">{part.name}</span>
      {summary !== undefined && (
        <span
          className={cn(
            'truncate text-muted-foreground',
            receiving !== undefined && 'tabular-nums'
          )}
          title={summary}
        >
          {summary}
        </span>
      )}
    </>
  )
}
