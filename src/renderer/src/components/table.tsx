import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { Button, buttonClass } from '@renderer/components/button'
import { Checkbox, type CheckboxProps } from '@renderer/components/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/tooltip'
import { cn } from '@renderer/lib/cn'
import * as React from 'react'

/** The order of a sorted column. */
export type TableSortDirection = 'ascending' | 'descending'

/**
 * How a table draws when it is narrower than 28rem: `"comparison"` keeps its columns and scrolls
 * sideways, `"content"` draws each row as a card.
 */
export type TableLayout = 'comparison' | 'content'

/** The height of a record row: 36, 44 or 52px. A touch screen never draws one under 44px. */
export type TableDensity = 'compact' | 'default' | 'spacious'

/** Where a pinned cell stays while its table scrolls sideways. */
export type TablePinned = Readonly<{
  side: 'start' | 'end'
  /** The total width of the pinned columns between this one and that side: pixels, or a CSS length. */
  offset: number | string
}>

type TableContextValue = Readonly<{
  isGrid: boolean
  layout: TableLayout
  density: TableDensity
}>

const TableContext = React.createContext<TableContextValue>({
  isGrid: false,
  layout: 'comparison',
  density: 'default'
})

/** Props for {@link Table}. */
export type TableProps = useRender.ComponentProps<'table'> & {
  /**
   * Set `"content"` when each row is read on its own; give its cells a `label`. Its header row is
   * hidden on a card and shows while a control in it has focus.
   */
  layout?: TableLayout | undefined
  /** The height of record rows; a touch screen never draws one under 44px. */
  density?: TableDensity | undefined
}

/**
 * A table for comparing values down a column, in place of shadcn/ui's `Table`.
 *
 * It holds no state: sort with `useSort` from `@/hooks/use-sort`, and wire selection, peek, expanded
 * rows and the keyboard model with `useTreegrid` from `@/hooks/use-treegrid`, which makes it a
 * treegrid whose body rows are one tab stop.
 * The table sorts, groups and loads nothing: render the rows in order, and only the children of
 * expanded rows.
 *
 * Screen readers announce the table by its `TableCaption`. Mark a column's `TableHead` and its
 * `TableCell`s alike with `narrow` and `pinned`, and keep hidden values in peek and on the row's
 * page. A pinned cell takes the colour in `--table-surface`, the page's background unless you set
 * it, such as to `var(--card)` inside a card. Pin few, narrow columns, so that the others have room
 * to scroll on a phone.
 */
export function Table({
  layout = 'comparison',
  density = 'default',
  render,
  className,
  ...props
}: TableProps): React.ReactElement {
  const isGrid = props.role === 'treegrid' || props.role === 'grid'
  const element = useRender({
    defaultTagName: 'table',
    render,
    state: { slot: 'table', layout },
    props: mergeProps<'table'>(
      {
        className: cn(
          'w-full caption-top border-separate border-spacing-0 text-sm',
          layout === 'content' && '@max-stack:block',
          className
        )
      },
      props
    )
  })
  const context = React.useMemo(() => ({ isGrid, layout, density }), [isGrid, layout, density])

  return (
    <TableContext.Provider value={context}>
      <div data-slot="table-container" className="@container relative w-full overflow-x-auto">
        {element}
      </div>
    </TableContext.Provider>
  )
}

/**
 * The table's name; screen readers announce the table by it. Hide it with `sr-only` when a heading
 * beside the table already names it.
 */
export function TableCaption({
  render,
  className,
  ...props
}: useRender.ComponentProps<'caption'>): React.ReactElement {
  return useRender({
    defaultTagName: 'caption',
    render,
    state: { slot: 'table-caption' },
    props: mergeProps<'caption'>(
      { className: cn('pb-2 text-left font-medium text-sm', className) },
      props
    )
  })
}

/** A group of `TableColumn`s, placed after `TableCaption` and before `TableHeader`. */
export function TableColumnGroup({
  render,
  ...props
}: useRender.ComponentProps<'colgroup'>): React.ReactElement {
  return useRender({
    defaultTagName: 'colgroup',
    render,
    state: { slot: 'table-column-group' },
    props
  })
}

/** One column, or `span` columns, of a `TableColumnGroup`. */
export function TableColumn({
  render,
  ...props
}: useRender.ComponentProps<'col'>): React.ReactElement {
  return useRender({ defaultTagName: 'col', render, state: { slot: 'table-column' }, props })
}

type Section = 'head' | 'body' | 'foot'

const SectionContext = React.createContext<Section>('body')

/** The header rows, holding one `TableHead` per column. */
export function TableHeader({
  render,
  className,
  ...props
}: useRender.ComponentProps<'thead'>): React.ReactElement {
  const { layout } = React.useContext(TableContext)
  const element = useRender({
    defaultTagName: 'thead',
    render,
    state: { slot: 'table-header' },
    props: mergeProps<'thead'>(
      {
        className: cn(
          layout === 'content' && '@max-stack:sr-only @max-stack:focus-within:not-sr-only',
          className
        )
      },
      props
    )
  })
  return <SectionContext.Provider value="head">{element}</SectionContext.Provider>
}

/** The body rows. */
export function TableBody({
  render,
  className,
  ...props
}: useRender.ComponentProps<'tbody'>): React.ReactElement {
  const { layout } = React.useContext(TableContext)
  const element = useRender({
    defaultTagName: 'tbody',
    render,
    state: { slot: 'table-body' },
    props: mergeProps<'tbody'>(
      {
        className: cn(
          layout === 'content' && '@max-stack:flex @max-stack:flex-col @max-stack:gap-related',
          className
        )
      },
      props
    )
  })
  return <SectionContext.Provider value="body">{element}</SectionContext.Provider>
}

/** Summary rows, such as totals, after the body. */
export function TableFooter({
  render,
  className,
  ...props
}: useRender.ComponentProps<'tfoot'>): React.ReactElement {
  const { layout } = React.useContext(TableContext)
  const element = useRender({
    defaultTagName: 'tfoot',
    render,
    state: { slot: 'table-footer' },
    props: mergeProps<'tfoot'>(
      {
        className: cn('font-medium', layout === 'content' && '@max-stack:block', className)
      },
      props
    )
  })
  return <SectionContext.Provider value="foot">{element}</SectionContext.Provider>
}

type RowContextValue =
  | { kind: 'static' }
  | { kind: 'loading' }
  | { kind: 'record' | 'group'; nameId: string }

const RowContext = React.createContext<RowContextValue>({ kind: 'static' })

const rowClass =
  'group/table-row relative [--row-ring:0px] [--row-ring-color:transparent] [--row-tint:transparent]'

const cardRowClass =
  '@max-stack:flex @max-stack:h-auto @max-stack:flex-col @max-stack:gap-related @max-stack:rounded-lg @max-stack:border @max-stack:bg-[linear-gradient(var(--row-tint),var(--row-tint))] @max-stack:p-3 @max-stack:[box-shadow:inset_0_0_0_var(--row-ring)_var(--row-ring-color)]'

const gridRowClass =
  'has-data-[slot=table-row-link]:cursor-pointer data-opens:cursor-pointer outline-none focus-visible:[--row-ring:2px] focus-visible:[--row-ring-color:var(--ring)] data-peeked:not-focus-visible:[--row-ring:1px] data-peeked:not-focus-visible:[--row-ring-color:color-mix(in_oklab,var(--ring)_40%,transparent)]'

const gridRecordClass =
  'hover:[--row-tint:var(--state-hover)] focus-visible:[--row-tint:var(--state-hover)] data-peeked:[--row-tint:var(--state-hover)] aria-selected:[--row-tint:var(--state-hover)] aria-selected:hover:[--row-tint:var(--state-active)] has-[[data-table-row-action]:focus-visible]:[--row-tint:var(--state-hover)]'

const rowHeight: Readonly<Record<TableDensity, string>> = {
  compact: 'h-row-compact pointer-coarse:h-row',
  default: 'h-row',
  spacious: 'h-row-spacious'
}

const cellPaint =
  'bg-[linear-gradient(var(--row-tint,transparent),var(--row-tint,transparent))] [box-shadow:inset_0_var(--row-ring,0px)_0_var(--row-ring-color,transparent),inset_0_calc(-1*var(--row-ring,0px))_0_var(--row-ring-color,transparent),inset_var(--edge-start)_0_0_var(--row-ring-color,transparent),inset_calc(-1*var(--edge-end))_0_0_var(--row-ring-color,transparent)] [--edge-end:0px] [--edge-start:0px] first:[--edge-start:var(--row-ring,0px)] last:[--edge-end:var(--row-ring,0px)] @max-hide:[&:nth-last-child(1_of_:not([data-narrow=hide]))]:[--edge-end:var(--row-ring,0px)]'

const sectionCorners: Readonly<Record<Section, string>> = {
  head: 'first:rounded-tl-sm last:rounded-tr-sm @max-hide:[&:nth-last-child(1_of_:not([data-narrow=hide]))]:rounded-tr-sm',
  body: '',
  foot: 'first:rounded-bl-sm last:rounded-br-sm @max-hide:[&:nth-last-child(1_of_:not([data-narrow=hide]))]:rounded-br-sm'
}

/** Props for {@link TableRow} and {@link TableGroupRow}. */
export type TableRowProps = useRender.ComponentProps<'tr'> & {
  /** Set one higher than the parent record's level on its child rows. */
  level?: number | undefined
  /** Draws the row selected and tells screen readers it is; leave it unset on a row that cannot be selected. `useTreegridRow` sets it. */
  selected?: boolean | undefined
  /** Tells screen readers the row is expanded; leave it unset on a row without children. `useTreegridRow` sets it. */
  expanded?: boolean | undefined
  /** Draws the row as the one whose preview is open; `useTreegridRow` sets it. */
  peeked?: boolean | undefined
}

/** One row. In `TableBody` it is a record or a child row, and holds the record's parts. */
export function TableRow(props: TableRowProps): React.ReactElement {
  const section = React.useContext(SectionContext)
  return section === 'body' ? <BodyRow kind="record" {...props} /> : <StaticRow {...props} />
}

function StaticRow({
  level: _level,
  selected: _selected,
  expanded: _expanded,
  peeked: _peeked,
  render,
  className,
  ...props
}: TableRowProps) {
  const section = React.useContext(SectionContext)
  const { layout, density } = React.useContext(TableContext)
  return useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: 'table-row' },
    props: mergeProps<'tr'>(
      {
        className: cn(
          rowClass,
          section !== 'body' && '[--row-tint:var(--muted)]',
          section === 'foot' && rowHeight[density],
          layout === 'content' && section !== 'head' && cardRowClass,
          className
        )
      },
      props
    )
  })
}

function BodyRow({
  kind,
  level = 1,
  selected,
  expanded,
  peeked = false,
  render,
  className,
  ...props
}: TableRowProps & { kind: 'record' | 'group' }) {
  const { isGrid, layout, density } = React.useContext(TableContext)
  const nameId = React.useId()
  const context = React.useMemo<RowContextValue>(() => ({ kind, nameId }), [kind, nameId])
  const element = useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: kind === 'group' ? 'table-group-row' : 'table-row', peeked },
    props: mergeProps<'tr'>(
      {
        'aria-level': isGrid ? level : undefined,
        'aria-labelledby': isGrid ? nameId : undefined,
        'aria-selected': selected,
        'aria-expanded': expanded,
        className: cn(
          rowClass,
          isGrid && gridRowClass,
          kind === 'group'
            ? cn(
                rowHeight.compact,
                '[--row-tint:color-mix(in_oklab,var(--muted)_40%,transparent)]',
                isGrid && 'hover:[--row-tint:color-mix(in_oklab,var(--muted)_70%,transparent)]'
              )
            : cn(rowHeight[density], isGrid && gridRecordClass),
          layout === 'content' && cardRowClass,
          className
        )
      },
      props
    )
  })
  return <RowContext.Provider value={context}>{element}</RowContext.Provider>
}

/**
 * The header row of a group. Keep its counts and sums while the group is collapsed. Enter and Space
 * toggle it; render its rows after it only while it is expanded, and hide a group with no rows.
 */
export function TableGroupRow(props: TableRowProps): React.ReactElement {
  return <BodyRow kind="group" {...props} />
}

/** A placeholder row for loading; compose the same cells as the rows that replace it. */
export function TableRowLoading({
  render,
  className,
  ...props
}: useRender.ComponentProps<'tr'>): React.ReactElement {
  const { layout, density } = React.useContext(TableContext)
  const element = useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: 'table-row-loading' },
    props: mergeProps<'tr'>(
      {
        className: cn(
          rowClass,
          rowHeight[density],
          layout === 'content' && cardRowClass,
          className
        ),
        'aria-hidden': true
      },
      props
    )
  })
  return <RowContext.Provider value={{ kind: 'loading' }}>{element}</RowContext.Provider>
}

/** How a column behaves when the table is narrow. */
export type TableNarrow = 'keep' | 'abbreviate' | 'hide'

const narrowClass: Readonly<Record<TableNarrow, string>> = {
  keep: '',
  abbreviate:
    '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline',
  hide: '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline @max-hide:hidden'
}

/** Props for {@link TableHead} and {@link TableCell}. */
type CellOptions = {
  /** Set `"end"` on a numeric column. */
  align?: 'start' | 'end'
  /** Set on a column's `TableHead` and `TableCell`s alike. */
  narrow?: TableNarrow
  /**
   * Keeps the column in view while the table scrolls sideways; set it on the column's `TableHead`
   * and `TableCell`s alike. With TanStack Table, pass `column.getStart("start")` or
   * `column.getAfter("end")` and size the column to `column.getSize()`.
   */
  pinned?: TablePinned | undefined
}

function Bar({ className }: { className: string }) {
  return (
    <span
      className={cn('block h-2 rounded-sm bg-foreground/8 motion-safe:animate-pulse', className)}
    />
  )
}

function cellClass(
  { align = 'start', narrow = 'keep', pinned }: CellOptions,
  layout: TableLayout,
  section: Section
): string {
  return cn(
    'whitespace-nowrap px-2 align-middle',
    cellPaint,
    sectionCorners[section],
    pinned !== undefined && 'z-raised bg-(--table-surface,var(--background))',
    align === 'end' && 'text-right tabular-nums',
    narrowClass[narrow],
    layout === 'content' &&
      section !== 'head' &&
      cn(
        '@max-stack:w-full @max-stack:max-w-none @max-stack:whitespace-normal @max-stack:bg-none @max-stack:p-0 @max-stack:text-left @max-stack:[box-shadow:none] @max-stack:wrap-anywhere @max-stack:has-data-[slot=table-row-link]:max-w-none',
        narrow !== 'hide' && '@max-stack:block',
        pinned !== undefined && '@max-stack:bg-transparent'
      )
  )
}

function pinnedStyle(pinned: TablePinned | undefined): React.CSSProperties | undefined {
  if (pinned === undefined) {
    return undefined
  }
  return pinned.side === 'start'
    ? { position: 'sticky', insetInlineStart: pinned.offset }
    : { position: 'sticky', insetInlineEnd: pinned.offset }
}

/** Props for {@link TableHead}. */
export type TableHeadProps = Omit<useRender.ComponentProps<'th'>, 'align'> & CellOptions

/**
 * A header cell. In `TableHeader`, put a `TableSortButton` in it to sort by its column. In a body or
 * footer row it names the row; screen readers read a row by it, so hold the row's `TableRowLink` or
 * the group's name.
 */
export function TableHead({
  align,
  narrow,
  pinned,
  render,
  className,
  children,
  ...props
}: TableHeadProps): React.ReactElement {
  const section = React.useContext(SectionContext)
  const row = React.useContext(RowContext)
  const { layout } = React.useContext(TableContext)
  const isColumnHeader = section === 'head'

  return useRender({
    defaultTagName: 'th',
    render,
    state: {
      slot: 'table-head',
      align: align === 'end' ? 'end' : undefined,
      narrow: narrow === 'hide' ? 'hide' : undefined
    },
    props: mergeProps<'th'>(
      {
        scope: isColumnHeader ? 'col' : 'row',
        id: row.kind === 'record' || row.kind === 'group' ? row.nameId : undefined,
        className: cn(
          'text-left',
          cellClass({ align, narrow, pinned }, layout, section),
          isColumnHeader
            ? 'h-9 font-medium text-muted-foreground text-xs'
            : 'font-normal has-data-[slot=table-row-link]:w-full has-data-[slot=table-row-link]:max-w-0',
          !isColumnHeader && row.kind === 'loading' && 'w-full max-w-0',
          className
        ),
        style: pinnedStyle(pinned),
        children:
          row.kind === 'loading' && children !== undefined && children !== null ? (
            <Bar className="w-32 max-w-full" />
          ) : (
            children
          )
      },
      props
    )
  })
}

/** Props for {@link TableSortButton}. */
export type TableSortButtonProps = useRender.ComponentProps<'button'> & {
  /** The order while this column is the sorted one; `null` or unset while it is not. */
  direction?: TableSortDirection | null | undefined
}

/**
 * The button in a column's `TableHead` that sorts by the column, with an arrow showing the order,
 * or up and down chevrons while another column is sorted.
 * Spread `useSortHeader(sort, column).buttonProps` on it to sort on a press, and
 * `useTreegridSortButton(grid)` to move between headers with ← →. In a table `useTreegrid` wires it
 * is not a tab stop while the table has rows: ↑ from the first row reaches it, so name that key in a
 * hint below the table.
 */
export function TableSortButton({
  direction = null,
  render,
  className,
  children,
  ...props
}: TableSortButtonProps): React.ReactElement {
  return useRender({
    defaultTagName: 'button',
    render,
    state: { slot: 'table-sort-button' },
    props: mergeProps<'button'>(
      {
        type: 'button',
        className: cn(
          'group/sort inline-flex min-h-6 cursor-pointer items-center gap-related rounded-sm text-left font-medium outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring [[data-align=end]_&]:flex-row-reverse [[data-align=end]_&]:text-right pointer-coarse:min-h-11',
          direction !== null && 'text-foreground',
          className
        ),
        children: (
          <>
            {children}
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              className={cn(
                'size-3.5 shrink-0',
                direction === null &&
                  'invisible group-hover/sort:visible group-focus-visible/sort:visible pointer-coarse:visible',
                direction === 'descending' && 'rotate-180'
              )}
            >
              <path
                d={
                  direction === null
                    ? 'M5 6.5 8 3.5l3 3M5 9.5l3 3 3-3'
                    : 'M8 12.5v-9M4.5 7 8 3.5 11.5 7'
                }
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        )
      },
      props
    )
  })
}

/** Props for {@link TableCell}. */
export type TableCellProps = Omit<useRender.ComponentProps<'td'>, 'align'> &
  CellOptions & {
    /**
     * The column's name, drawn above the value when a `"content"` table draws rows as cards. Screen
     * readers read the column header instead.
     */
    label?: string | undefined
    /** Sets the value in the monospace font, for codes and figures compared character by character. */
    mono?: boolean | undefined
  }

function isRowControl(children: React.ReactNode): boolean {
  return (
    React.isValidElement(children) &&
    (children.type === TableRowSelect || children.type === TableRowExpand)
  )
}

/** A data cell. */
export function TableCell({
  align,
  narrow,
  pinned,
  label,
  mono = false,
  render,
  className,
  children,
  ...props
}: TableCellProps): React.ReactElement {
  const row = React.useContext(RowContext)
  const section = React.useContext(SectionContext)
  const { isGrid, layout } = React.useContext(TableContext)
  const value =
    row.kind === 'loading' &&
    children !== undefined &&
    children !== null &&
    !isRowControl(children) ? (
      <Bar className={cn('w-16', align === 'end' && 'ml-auto')} />
    ) : (
      children
    )
  return useRender({
    defaultTagName: 'td',
    render,
    state: { slot: 'table-cell', narrow: narrow === 'hide' ? 'hide' : undefined },
    props: mergeProps<'td'>(
      {
        role: isGrid ? 'gridcell' : undefined,
        className: cn(
          cellClass({ align, narrow, pinned }, layout, section),
          mono && 'font-mono',
          className
        ),
        style: pinnedStyle(pinned),
        children:
          layout === 'content' && label !== undefined ? (
            <>
              <span
                aria-hidden="true"
                className="hidden font-sans text-muted-foreground text-xs @max-stack:block"
              >
                {label}
              </span>
              {value}
            </>
          ) : (
            value
          )
      },
      props
    )
  })
}

/** A line under a cell's value, drawn only on a narrow table; put a hidden column's value here. */
export function TableCellDetail({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'table-cell-detail' },
    props: mergeProps<'span'>(
      { className: cn('block truncate text-muted-foreground text-xs @hide:hidden', className) },
      props
    )
  })
}

function useBodyRowPart(part: string) {
  const row = React.useContext(RowContext)
  if (row.kind === 'static') {
    throw new Error(
      `${part} must be rendered inside a TableRow in a TableBody, a TableGroupRow or a TableRowLoading.`
    )
  }
  return row
}

const controlClass = 'flex size-6 shrink-0 items-center justify-center pointer-coarse:size-11'

/** Props for {@link TableSelectAll}. */
export type TableSelectAllProps = CheckboxProps &
  Readonly<{
    /** The action in words, such as "Select all"; its tooltip shows it. */
    label: string
  }>

/**
 * The checkbox in a column's `TableHead` that selects every selectable row. Spread
 * `useSelectionCheckbox` on it, and `useSelectionClear`'s `onKeyDown` so that Esc on it clears. A `"content"` table hides it while it draws cards, so
 * give the caller another way to select every row there.
 */
export function TableSelectAll({
  label,
  className,
  ...props
}: TableSelectAllProps): React.ReactElement {
  const { layout } = React.useContext(TableContext)
  return (
    <span
      data-slot="table-select-all"
      className={cn(controlClass, layout === 'content' && '@max-stack:invisible')}
    >
      <Tooltip>
        <TooltipTrigger render={<Checkbox aria-label={label} className={className} {...props} />} />
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </span>
  )
}

/** Props for {@link TableRowMessage}. */
export type TableRowMessageProps = useRender.ComponentProps<'tr'> & {
  /** How many columns the message spans: every column of the table. */
  colSpan: number
}

/**
 * A row holding one message across the table, in `TableBody`: that there are no rows, or what failed
 * to load with the control that retries it.
 */
export function TableRowMessage({
  colSpan,
  render,
  className,
  children,
  ...props
}: TableRowMessageProps): React.ReactElement {
  const { isGrid, layout } = React.useContext(TableContext)
  return useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: 'table-row-message' },
    props: mergeProps<'tr'>(
      {
        className: cn(layout === 'content' && '@max-stack:block', className),
        children: (
          <td
            role={isGrid ? 'gridcell' : undefined}
            colSpan={colSpan}
            className={cn(
              'px-2 py-6 text-left text-muted-foreground',
              layout === 'content' && '@max-stack:block'
            )}
          >
            <div className="sticky start-2 [max-width:calc(100cqw-var(--spacing)*4)]">
              {children}
            </div>
          </td>
        )
      },
      props
    )
  })
}

/** Props for {@link TableRowSelect}. */
export type TableRowSelectProps = CheckboxProps & ControlLabelProps

type ControlLabelProps = Readonly<{
  /** The action in words, such as "Select"; screen readers hear it followed by the row's name, and its tooltip shows it. */
  label: string
  /** The key that does the same on the focused row, in `aria-keyshortcuts` syntax, such as "X"; its tooltip shows it. */
  shortcut?: string | undefined
}>

/**
 * The row's selection checkbox; a row without one cannot be selected. Spread
 * `useTreegridRow`'s `selectProps` on it. Screen readers hear its `label`, such as "Select" or
 * "Select group", and the row's name. It shows on row hover, on focus and while checked. In a
 * table `useTreegrid` wires it is not a tab stop: X or Shift+Space on the focused row toggles it.
 */
export function TableRowSelect({
  label,
  shortcut,
  className,
  ...props
}: TableRowSelectProps): React.ReactElement {
  const row = useBodyRowPart('TableRowSelect')
  const { isGrid } = React.useContext(TableContext)
  const labelId = React.useId()

  if (row.kind === 'loading') {
    return <span data-slot="table-row-select" className={controlClass} />
  }

  return (
    <span
      data-slot="table-row-select"
      className={cn(
        controlClass,
        isGrid
          ? 'invisible has-data-checked:visible has-data-indeterminate:visible pointer-coarse:visible group-hover/table-row:visible group-focus-visible/table-row:visible'
          : 'opacity-0 has-focus-visible:opacity-100 has-data-checked:opacity-100 has-data-indeterminate:opacity-100 pointer-coarse:opacity-100 group-hover/table-row:opacity-100'
      )}
    >
      <span id={labelId} className="sr-only">
        {label}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Checkbox
              {...(isGrid ? { tabIndex: -1 } : {})}
              aria-keyshortcuts={shortcut}
              aria-labelledby={`${labelId} ${row.nameId}`}
              className={className}
              {...props}
            />
          }
        />
        <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
      </Tooltip>
    </span>
  )
}

/** Props for {@link TableRowExpand}. */
export type TableRowExpandProps = Omit<useRender.ComponentProps<'button'>, 'children' | 'type'> &
  ControlLabelProps

/**
 * The chevron that shows or hides the row's children; render it only on a row that has children,
 * and spread `useTreegridRow`'s `expandProps` on it, which hold the `label` and `shortcut` for the
 * row's state, such as "Collapse" and "ArrowLeft" while it is expanded. Without `useTreegrid`, pass
 * them yourself. It points down while the row is expanded; screen readers hear the label, described
 * by the row's name. In
 * a table `useTreegrid` wires it is not a tab stop: → and ← on the focused row expand and collapse it.
 */
export function TableRowExpand({
  label,
  shortcut,
  render,
  disabled,
  className,
  ...props
}: TableRowExpandProps): React.ReactElement {
  const row = useBodyRowPart('TableRowExpand')
  const { isGrid } = React.useContext(TableContext)

  if (row.kind === 'loading') {
    return <span data-slot="table-row-expand" className={controlClass} />
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={render}
        disabled={disabled}
        {...mergeProps<'button'>(
          {
            tabIndex: isGrid ? -1 : undefined,
            'aria-label': label,
            'aria-keyshortcuts': shortcut,
            'aria-describedby': row.nameId,
            className: cn(
              controlClass,
              'cursor-pointer rounded-sm text-muted-foreground transition-colors hover:bg-state-active hover:text-foreground',
              className
            )
          },
          props
        )}
        data-slot="table-row-expand"
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="size-4 group-aria-expanded/table-row:rotate-90 motion-safe:transition-transform"
        >
          <path
            d="M6 3.5 10.5 8 6 12.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

const actionMarker = { 'data-table-row-action': '', 'data-slot': 'button', 'data-variant': 'ghost' }

const actionClass = cn(
  buttonClass({ variant: 'ghost', size: 'icon-sm' }),
  'text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 aria-expanded:text-foreground aria-expanded:opacity-100 aria-pressed:text-foreground pointer-coarse:size-11 pointer-coarse:opacity-100 pointer-coarse:after:hidden group-hover/table-row:opacity-100 group-focus-visible/table-row:opacity-100 [&[aria-pressed]]:opacity-100'
)

/** Props for {@link TableRowAction}. */
export type TableRowActionProps = Omit<useRender.ComponentProps<'button'>, 'render' | 'disabled'> &
  ControlLabelProps &
  (
    | { render?: undefined; disabled?: boolean | undefined }
    | {
        /** Set `disabled` on this element, not on the action. */
        render: useRender.ComponentProps<'button'>['render']
        disabled?: never
      }
  )

/**
 * The row's one action, a ghost icon button holding the icon you pass as children; put it in the
 * row's last `TableCell`, under a `TableHead` whose name only screen readers read. Render it as the
 * `render` of a menu, popover or dialog trigger, or pass a link through its own `render`; put more
 * than one action in a menu. In a table `useTreegrid` wires it is not a tab stop: Tab on the
 * focused row moves to it. Screen readers hear its label followed by the row's name.
 */
export function TableRowAction({
  label,
  shortcut,
  render,
  disabled,
  className,
  children,
  ref,
  ...props
}: TableRowActionProps): React.ReactElement {
  const row = useBodyRowPart('TableRowAction')
  const { isGrid } = React.useContext(TableContext)
  const labelId = React.useId()

  if (row.kind === 'group') {
    throw new Error('TableRowAction must be rendered inside a TableRow or TableRowLoading.')
  }
  if (row.kind === 'loading') {
    return <span className={controlClass} />
  }

  return (
    <Tooltip disabled={props['aria-expanded'] === true}>
      <TooltipTrigger
        render={render ?? <Button variant="ghost" size="icon-sm" aria-label={label} />}
        disabled={disabled}
        ref={ref}
        {...mergeProps<'button'>(
          {
            'aria-labelledby': `${labelId} ${row.nameId}`,
            'aria-keyshortcuts': shortcut,
            className: cn(actionClass, className)
          },
          props,
          isGrid ? { tabIndex: -1 } : {}
        )}
        {...actionMarker}
      >
        <span id={labelId} className="sr-only">
          {label}
        </span>
        {children}
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * The link to the row's own page, holding the row's name. Pass your router's link through
 * `render`. In a table `useTreegrid` wires it is not a tab stop: the row is, Enter on the focused row
 * follows the link, and so does a click anywhere on the row except on its controls.
 */
export function TableRowLink({
  render,
  className,
  children,
  ...props
}: useRender.ComponentProps<'a'>): React.ReactElement {
  const row = useBodyRowPart('TableRowLink')
  const { isGrid } = React.useContext(TableContext)
  const isLoading = row.kind === 'loading'
  return useRender({
    defaultTagName: 'a',
    render: isLoading ? <span /> : render,
    state: { slot: 'table-row-link' },
    props: isLoading
      ? { className: 'block', children: <Bar className="w-32 max-w-full" /> }
      : mergeProps<'a'>(
          {
            tabIndex: isGrid ? -1 : undefined,
            className: cn(
              'block truncate font-medium',
              isGrid
                ? 'outline-none'
                : 'rounded-sm outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              className
            ),
            children
          },
          props
        )
  })
}
