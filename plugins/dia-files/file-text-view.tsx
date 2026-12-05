import { useProvided } from '@dia/renderer-plugin'
import { type CodeLineProps, HighlightKey } from '@dia-plugin/dia-highlight/highlight'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type ComponentType,
  type CSSProperties,
  useEffect,
  useRef,
  useSyncExternalStore
} from 'react'
import type { FileLines } from './plain-lines'

/** The height in pixels of one line of {@link FileTextView}; `.dia-code[data-nowrap]` sets the same line height. */
export const ROW_HEIGHT = 20

const OVERSCAN = 20

function PlainCodeLine({ line, number, mark }: CodeLineProps): React.JSX.Element {
  return (
    <span data-line={number} data-mark={mark}>
      {line.text}
    </span>
  )
}

/** Props of {@link FileTextView}. */
export interface FileTextViewProps {
  /** The file's lines; the view re-renders as they grow or gain tokens. */
  readonly lines: FileLines
  /** True once every line has arrived. */
  readonly complete: boolean
  /** The 1-based line to scroll to and mark, if any. */
  readonly line: number | undefined
  /** Changes on every request to show `line`, so the same line can be scrolled to again. */
  readonly request: number
}

/**
 * Draws a file's lines with line numbers, one 20 px row per line that never wraps, keeping only the
 * rows near the viewport in the DOM. Scrolls `line` to the middle of the view once it has arrived and
 * marks it; when the file is `complete` and shorter, scrolls to its last line and marks nothing. Fills
 * its parent's height and scrolls in both directions.
 */
export function FileTextView({
  lines,
  complete,
  line,
  request
}: FileTextViewProps): React.JSX.Element {
  'use no memo'
  const Line: ComponentType<CodeLineProps> = useProvided(HighlightKey)?.CodeLine ?? PlainCodeLine
  useSyncExternalStore(lines.subscribe, lines.version)
  const count = lines.lineCount()
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN
  })
  const scrolledFor = useRef<number | undefined>(undefined)
  const target =
    line === undefined ? undefined : line <= count ? line : complete ? count : undefined
  useEffect(() => {
    if (target === undefined || scrolledFor.current === request) return
    scrolledFor.current = request
    virtualizer.scrollToIndex(target - 1, { align: 'center' })
  })
  const marked = line !== undefined && line <= count ? line : undefined
  const digits = String(count).length
  return (
    <div ref={scrollRef} className="h-full overflow-auto">
      <pre
        className="dia-code relative m-0 font-mono text-xs"
        data-nowrap=""
        style={{ height: virtualizer.getTotalSize(), '--line-digits': digits } as CSSProperties}
      >
        {virtualizer.getVirtualItems().map((item) => (
          <div
            key={item.key}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: 'max-content',
              minWidth: '100%',
              height: ROW_HEIGHT,
              transform: `translateY(${item.start}px)`
            }}
          >
            <Line
              line={lines.line(item.index)}
              number={item.index + 1}
              mark={item.index + 1 === marked ? 'highlighted' : undefined}
            />
          </div>
        ))}
      </pre>
    </div>
  )
}
