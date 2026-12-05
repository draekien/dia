import type { LineMark } from '@dia-plugin/dia-highlight/highlight'

const MARKERS: ReadonlyArray<readonly [string, LineMark]> = [
  ['// [!code ++]', 'added'],
  ['# [!code ++]', 'added'],
  ['<!-- [!code ++] -->', 'added'],
  ['// [!code --]', 'removed'],
  ['# [!code --]', 'removed'],
  ['<!-- [!code --] -->', 'removed']
]

const withoutTrailingMarker = (
  line: string
): { readonly text: string; readonly mark?: LineMark } => {
  const trimmed = line.trimEnd()
  const found = MARKERS.find(([marker]) => trimmed.endsWith(marker))
  if (found === undefined) return { text: line }
  const [marker, mark] = found
  return { text: trimmed.slice(0, -marker.length).trimEnd(), mark }
}

const highlightedLines = (meta: string | undefined, lineCount: number): ReadonlyArray<number> => {
  const ranges = meta?.match(/\{([\d,\s-]+)\}/)?.[1]
  if (ranges === undefined) return []
  return ranges.split(',').flatMap((range) => {
    const [from, to = from] = range.split('-').map((bound) => Number.parseInt(bound, 10))
    if (from === undefined || to === undefined || Number.isNaN(from) || Number.isNaN(to)) return []
    const first = Math.max(1, from)
    const last = Math.min(lineCount, to)
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, offset) => first + offset)
  })
}

/**
 * Reads a Markdown fence's line marks. `code` is the fence's text without its final newline, and
 * `meta` is the text after the language on the opening fence. `{1,3-4}` in `meta` marks those lines
 * `highlighted`; a line ending in `// [!code ++]` or `// [!code --]` (or the `#` and `<!-- -->` forms)
 * is marked `added` or `removed`, and the marker is removed from the returned `code`. Only the last
 * line's text can differ between two calls on a fence that streams in, so a highlighter keeps the
 * fence's earlier lines.
 */
export const fenceMarks = (
  code: string,
  meta: string | undefined
): { readonly code: string; readonly marks: ReadonlyMap<number, LineMark> } => {
  const rawLines = code.split('\n')
  const marks = new Map<number, LineMark>(
    highlightedLines(meta, rawLines.length).map((line) => [line, 'highlighted'])
  )
  const lines = rawLines.map((line, index) => {
    const { text, mark } = withoutTrailingMarker(line)
    if (mark !== undefined) marks.set(index + 1, mark)
    return text
  })
  return { code: lines.join('\n'), marks }
}
