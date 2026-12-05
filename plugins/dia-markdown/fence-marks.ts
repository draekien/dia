import type { LineMark } from '@dia-plugin/dia-highlight/highlight'

const MARKERS: ReadonlyArray<readonly [string, LineMark]> = ['++', '--'].flatMap((change) => {
  const mark: LineMark = change === '++' ? 'added' : 'removed'
  const notation = `[!code ${change}]`
  return [
    [`// ${notation}`, mark],
    [`# ${notation}`, mark],
    [`<!-- ${notation} -->`, mark]
  ] as const
})

const withoutTrailingMarker = (
  line: string
): { readonly text: string; readonly mark?: LineMark } => {
  const trimmed = line.trimEnd()
  const found = MARKERS.find(([marker]) => trimmed.endsWith(marker))
  if (found === undefined) return { text: line }
  const [marker, mark] = found
  return { text: trimmed.slice(0, -marker.length).trimEnd(), mark }
}

const isMarkerStart = (text: string): boolean =>
  text !== '' && MARKERS.some(([marker]) => marker.startsWith(text))

const LONGEST_MARKER = Math.max(...MARKERS.map(([marker]) => marker.length))

const hidingUnfinishedMarker = (line: string): string => {
  for (let start = Math.max(0, line.length - LONGEST_MARKER); start <= line.length; start++) {
    const marker = line.slice(start).trimStart()
    if (marker === '' || isMarkerStart(marker)) return line.slice(0, start).trimEnd()
  }
  return line
}

const highlightedLines = (meta: string | undefined): ReadonlyArray<number> => {
  const ranges = meta?.match(/\{([\d,\s-]+)\}/)?.[1]
  if (ranges === undefined) return []
  return ranges.split(',').flatMap((range) => {
    const [from, to = from] = range.split('-').map((bound) => Number.parseInt(bound, 10))
    if (from === undefined || to === undefined || Number.isNaN(from) || Number.isNaN(to)) return []
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset)
  })
}

/**
 * Reads a Markdown fence's line marks. `code` is the fence's text without its final newline, and
 * `meta` is the text after the language on the opening fence. `{1,3-4}` in `meta` marks those lines
 * `highlighted`; a line ending in `// [!code ++]` or `// [!code --]` (or the `#` and `<!-- -->` forms)
 * is marked `added` or `removed`, and the marker is removed from the returned `code`. While a fence
 * streams in, the start of a marker at the end of the last line is left out of `code` as well, so
 * the returned `code` only grows as more of the fence arrives.
 */
export const fenceMarks = (
  code: string,
  meta: string | undefined
): { readonly code: string; readonly marks: ReadonlyMap<number, LineMark> } => {
  const marks = new Map<number, LineMark>(
    highlightedLines(meta).map((line) => [line, 'highlighted'])
  )
  const lines = code.split('\n').map((line, index) => {
    const { text, mark } = withoutTrailingMarker(line)
    if (mark !== undefined) marks.set(index + 1, mark)
    return text
  })
  const last = lines.length - 1
  lines[last] = hidingUnfinishedMarker(lines[last] ?? '')
  return { code: lines.join('\n'), marks }
}
