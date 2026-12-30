import { mergeProps } from '@base-ui/react/merge-props'
import { Popover } from '@base-ui/react/popover'
import { useRender } from '@base-ui/react/use-render'
import { Button, buttonClass } from '@renderer/components/button'
import { Card } from '@renderer/components/card'
import { Checkbox, type CheckboxProps } from '@renderer/components/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/tooltip'
import { cn } from '@renderer/lib/cn'
import * as React from 'react'

/** Props for {@link List}. */
export type ListProps = useRender.ComponentProps<'ul'>

/**
 * A list of records, one `ListRow` per record, optionally in `ListGroup`s. It holds no state and
 * handles no keys: spread `useList`'s `getListProps()` on it, and the props of `useListRow`,
 * `useListGroup` and `useListPeek` on the parts, for selection, peek, expanded groups and the
 * keyboard model the design rules give a list. Render
 * a `ListPeek` inside it to draw the peeked row's preview in a floating card.
 */
export function List({ render, className, ...props }: ListProps): React.ReactElement {
  return useRender({
    defaultTagName: 'ul',
    render,
    state: { slot: 'list' },
    props: mergeProps<'ul'>({ className: cn('@container flex flex-col', className) }, props)
  })
}

type ListRowContextValue =
  | { kind: 'record'; nameId: string; isSelected: boolean }
  | ({ kind: 'group' } & ListGroupContextValue)
  | { kind: 'loading' }

const ListRowContext = React.createContext<ListRowContextValue | null>(null)

function useRowContext(part: string): ListRowContextValue {
  const context = React.useContext(ListRowContext)
  if (context === null) {
    throw new Error(`${part} must be rendered inside a ListRow or ListRowLoading.`)
  }
  return context
}

/**
 * How a part behaves when the list is narrow. `"abbreviate"` swaps it for its short form and
 * `"hide"` also removes it on a narrower list; a hidden value must still appear in peek and on the
 * item's page.
 */
export type ListRowNarrow = 'keep' | 'abbreviate' | 'hide'

const narrowClass: Readonly<Record<ListRowNarrow, string>> = {
  keep: '',
  abbreviate:
    '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline',
  hide: '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline @max-hide:hidden'
}

const rowClass = 'group/list-row flex min-h-11 items-center rounded-sm px-2'

function Bar({ className }: { className: string }) {
  return (
    <span className={cn('block h-2 rounded-full bg-muted motion-safe:animate-pulse', className)} />
  )
}

/** Props for {@link ListRow}. */
export type ListRowProps = useRender.ComponentProps<'li'> & {
  /** Draws the row selected and tells screen readers it is; `useListRow`'s `rowProps` sets it. */
  selected?: boolean | undefined
  /** Draws the row as the one whose preview is open; `useListRow`'s `rowProps` sets it. */
  peeked?: boolean | undefined
}

/**
 * One item in a `List`. Its parts are named for the rank of the information they hold:
 * `ListRowSubject` (rank 1: what the row is about), one `ListRowFact` per fact the list exists
 * to compare (rank 2), and `ListRowLink` to the item's own page (rank 5). `ListPeek` previews
 * part of that page read-only; rank 4 is a `preview-card` on a
 * rank 1 or 2 value. Compose every row in a list with the same parts so its columns line up.
 */
export function ListRow({
  selected = false,
  peeked = false,
  render,
  className,
  ...props
}: ListRowProps): React.ReactElement {
  const nameId = React.useId()
  const context = React.useMemo<ListRowContextValue>(
    () => ({ kind: 'record', nameId, isSelected: selected }),
    [nameId, selected]
  )

  const element = useRender({
    defaultTagName: 'li',
    render,
    state: { slot: 'list-row', selected, peeked },
    props: mergeProps<'li'>(
      {
        className: cn(
          rowClass,
          'hover:bg-state-hover data-[selected]:bg-state-hover data-[selected]:hover:bg-state-active has-[[data-slot=list-row-link]:focus-visible]:bg-state-hover has-[[data-slot=list-row-link]:focus-visible]:inset-ring has-[[data-slot=list-row-link]:focus-visible]:inset-ring-ring/40 has-[[data-list-row-action]:focus-visible]:bg-state-hover data-peeked:bg-state-hover data-peeked:inset-ring data-peeked:inset-ring-ring/40',
          className
        )
      },
      props
    )
  })

  return <ListRowContext.Provider value={context}>{element}</ListRowContext.Provider>
}

/**
 * A placeholder row shown while items load, hidden from screen readers. Compose the same parts as
 * `ListRow`; give `ListRowId`, `ListRowName` and `ListRowFact` sample values so the columns keep
 * their widths when the rows arrive.
 */
export function ListRowLoading({
  render,
  className,
  ...props
}: useRender.ComponentProps<'li'>): React.ReactElement {
  const element = useRender({
    defaultTagName: 'li',
    render,
    state: { slot: 'list-row-loading' },
    props: mergeProps<'li'>({ className: cn(rowClass, className), 'aria-hidden': true }, props)
  })
  return <ListRowContext.Provider value={{ kind: 'loading' }}>{element}</ListRowContext.Provider>
}

type ControlLabelProps = Readonly<{
  /** The action in words, such as "Peek"; screen readers hear it followed by the row's name, and its tooltip shows it. */
  label: string
  /** The key that does the same on the focused row, in `aria-keyshortcuts` syntax, such as "Space"; its tooltip shows it. */
  shortcut?: string | undefined
}>

/** Props for {@link ListRowSelect}. */
export type ListRowSelectProps = CheckboxProps & ControlLabelProps

const selectClass = 'flex size-6 shrink-0 items-center justify-center pointer-coarse:size-11'

/**
 * The row's selection checkbox; pass `checked` and `onCheckedChange`, or spread
 * `useSelectionCheckbox(selection, [value])`. In a `ListGroupHeader` pass the group's row
 * values, so it shows mixed while only some are selected. It is not a tab stop: X on the focused
 * row toggles it. Its accessible name is its `label`, such as "Select" or "Select group", followed
 * by the row's name.
 */
export function ListRowSelect({
  label,
  shortcut,
  className,
  ...props
}: ListRowSelectProps): React.ReactElement {
  const row = useRowContext('ListRowSelect')
  const labelId = React.useId()

  if (row.kind === 'loading') {
    return <span data-slot="list-row-select" className={selectClass} />
  }

  return (
    <span
      data-slot="list-row-select"
      className={cn(
        selectClass,
        'invisible has-data-checked:visible has-data-indeterminate:visible pointer-coarse:visible group-hover/list-row:visible group-has-[[data-slot=list-row-link]:focus-visible]/list-row:visible group-has-[[data-slot=list-group-trigger]:focus-visible]/list-row:visible'
      )}
    >
      <span id={labelId} className="sr-only">
        {label}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Checkbox
              tabIndex={-1}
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

const linkClass = 'flex h-full min-h-11 min-w-0 flex-1 items-center gap-related pl-1'

const peekClass =
  'ml-1 flex size-6 shrink-0 items-center justify-center rounded-sm pointer-coarse:size-11'

/** Props for {@link ListRowPeek}. */
export type ListRowPeekProps = Omit<useRender.ComponentProps<'button'>, 'children' | 'type'> &
  ControlLabelProps

/**
 * A button at the end of the row that toggles peek, so a pointer reaches peek while a click on
 * `ListRowLink` opens the item's page; spread `useListRow`'s `peekTriggerProps` on it. It
 * is not a tab stop: Space on the focused row toggles peek. Its accessible name is its `label`,
 * such as "Peek", followed by the row's name; pass `aria-controls` the id of the element that
 * renders peek.
 */
export function ListRowPeek({
  label,
  shortcut,
  render,
  disabled,
  className,
  ...props
}: ListRowPeekProps): React.ReactElement {
  const row = useRowContext('ListRowPeek')
  const labelId = React.useId()

  if (row.kind !== 'record') {
    return <span data-slot="list-row-peek" className={peekClass} />
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={render}
        disabled={disabled}
        {...mergeProps<'button'>(
          {
            tabIndex: -1,
            'aria-keyshortcuts': shortcut,
            'aria-labelledby': `${labelId} ${row.nameId}`,
            className: cn(
              peekClass,
              'invisible cursor-pointer text-muted-foreground outline-none transition-colors hover:bg-state-active hover:text-foreground aria-expanded:visible aria-expanded:text-foreground pointer-coarse:visible group-hover/list-row:visible group-has-[[data-slot=list-row-link]:focus-visible]/list-row:visible group-has-[[data-list-row-action]:focus-visible]/list-row:visible',
              className
            )
          },
          props
        )}
        data-slot="list-row-peek"
      >
        <span id={labelId} className="sr-only">
          {label}
        </span>
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
          <path
            d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

const actionMarker = { 'data-list-row-action': '', 'data-slot': 'button', 'data-variant': 'ghost' }

const actionClass = cn(
  buttonClass({ variant: 'ghost', size: 'icon-sm' }),
  'ms-related text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 aria-expanded:text-foreground aria-expanded:opacity-100 aria-pressed:text-foreground pointer-coarse:size-11 pointer-coarse:opacity-100 pointer-coarse:after:hidden group-hover/list-row:opacity-100 group-has-[[data-slot=list-row-link]:focus-visible]/list-row:opacity-100 group-has-[[data-list-row-action]:focus-visible]/list-row:opacity-100 [&[aria-pressed]]:opacity-100'
)

/** Props for {@link ListRowAction}. */
export type ListRowActionProps = Omit<useRender.ComponentProps<'button'>, 'render' | 'disabled'> &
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
 * The row's one action, a ghost icon button holding the icon you pass as children. Render it as
 * the `render` of a menu, popover or dialog trigger, or pass a link through its own `render`; put
 * more than one action in a menu. It is not a tab stop: Tab on the focused row moves to it, then
 * into an open `ListPeek`. Screen readers hear its label followed by the row's name.
 */
export function ListRowAction({
  label,
  shortcut,
  render,
  disabled,
  className,
  children,
  ref,
  ...props
}: ListRowActionProps): React.ReactElement {
  const row = useRowContext('ListRowAction')
  const labelId = React.useId()

  if (row.kind === 'group') {
    throw new Error('ListRowAction must be rendered inside a ListRow or ListRowLoading.')
  }
  if (row.kind === 'loading') {
    return <span className={cn(selectClass, 'ms-related')} />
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
          { tabIndex: -1 }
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
 * The link to the item's own page (rank 5), holding `ListRowSubject` and the `ListRowFact`s.
 * Pass your router's link through `render`. It is the row's one focus target; spread `useListRow`'s
 * `linkProps` on it for the list's keys.
 */
export function ListRowLink({
  render,
  className,
  children,
  ...props
}: useRender.ComponentProps<'a'>): React.ReactElement {
  const row = useRowContext('ListRowLink')
  const isRecord = row.kind === 'record'

  return useRender({
    defaultTagName: 'a',
    render: isRecord ? render : <span />,
    state: { slot: 'list-row-link' },
    props: isRecord
      ? mergeProps<'a'>(
          {
            className: cn(linkClass, 'outline-none', className),
            children: (
              <>
                {children}
                {row.isSelected ? <span className="sr-only">, selected</span> : null}
              </>
            )
          },
          props
        )
      : { className: cn(linkClass, className), children }
  })
}

/** Props for a row part. */
export type ListRowPartProps = useRender.ComponentProps<'span'>

/** Props for a row part whose narrow behaviour the caller chooses. */
export type ListRowNarrowPartProps = ListRowPartProps & {
  narrow?: ListRowNarrow
}

function SizedBar({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative flex min-w-0 items-center">
      <span className="invisible flex min-w-0 items-center">{children}</span>
      <Bar className="absolute inset-x-0" />
    </span>
  )
}

function loadingContent(children: React.ReactNode, placeholder: React.ReactNode) {
  return children !== undefined && children !== null && children !== false && children !== '' ? (
    <SizedBar>{children}</SizedBar>
  ) : (
    placeholder
  )
}

function usePart(
  part: string,
  slot: string,
  partClassName: string,
  placeholder: React.ReactNode,
  { render, className, children, ...props }: ListRowPartProps,
  sizeToChildren = false
) {
  const row = useRowContext(part)
  const isRecord = row.kind === 'record'
  const loadingChildren = sizeToChildren ? loadingContent(children, placeholder) : placeholder
  return useRender({
    defaultTagName: 'span',
    render: isRecord ? render : <span />,
    state: { slot },
    props: mergeProps<'span'>(
      { className: cn(partClassName, className) },
      isRecord ? { ...props, children } : { children: loadingChildren }
    )
  })
}

/**
 * Rank 1: what the row is about. Holds an optional `ListRowMedia` and `ListRowId`, then one
 * `ListRowName` and an optional `ListRowDescription`.
 */
export function ListRowSubject({ children, ...props }: ListRowPartProps): React.ReactElement {
  return usePart(
    'ListRowSubject',
    'list-row-subject',
    'flex min-w-0 flex-1 items-center',
    children,
    { ...props, children }
  )
}

/** The item's ID, such as `REC-104`; IDs of up to 7 characters line up down the list. */
export function ListRowId({
  narrow = 'keep',
  ...props
}: ListRowNarrowPartProps): React.ReactElement {
  return usePart(
    'ListRowId',
    'list-row-id',
    cn(
      'min-w-list-id-min max-w-list-id-max shrink-0 truncate pr-related text-muted-foreground text-xs tabular-nums',
      narrowClass[narrow]
    ),
    <Bar className="w-12" />,
    props,
    true
  )
}

const mediaVariantClass = {
  default: '*:flex *:size-full *:items-center *:justify-center **:data-[abbreviation=long]:sr-only',
  icon: 'text-muted-foreground [&_svg]:size-4'
} as const

/** Props for {@link ListRowMedia}. */
export type ListRowMediaProps = ListRowNarrowPartProps &
  (
    | {
        /**
         * `"default"` holds a `status` or `entity` and draws only its media, with its name and
         * description read by screen readers only. `"icon"` holds one icon.
         */
        variant?: 'default'
      }
    | {
        variant: 'icon'
        /** What the icon stands for, such as "Invoice"; screen readers read it in place of the icon. */
        label: string
      }
  )

function mediaPartProps(props: ListRowMediaProps): ListRowPartProps {
  if (props.variant !== 'icon') {
    const { variant: _variant, narrow: _narrow, ...rest } = props
    return rest
  }
  const { variant: _variant, narrow: _narrow, label, children, ...rest } = props
  return {
    ...rest,
    role: 'img',
    'aria-label': label,
    children: <span aria-hidden="true">{children}</span>
  }
}

/** A picture of the item before the ID and the name, such as its status or kind. */
export function ListRowMedia(props: ListRowMediaProps): React.ReactElement {
  return usePart(
    'ListRowMedia',
    'list-row-media',
    cn(
      'mr-related flex size-6 shrink-0 items-center justify-center',
      mediaVariantClass[props.variant ?? 'default'],
      narrowClass[props.narrow ?? 'keep']
    ),
    props.variant === 'icon' ? (
      <span className="size-4 rounded-sm bg-muted" />
    ) : (
      <span>
        <span className="size-2.5 rounded-full bg-muted" />
      </span>
    ),
    mediaPartProps(props)
  )
}

/** The item's name, which is the row's accessible name; it is never hidden on a narrow list. */
export function ListRowName(props: ListRowPartProps): React.ReactElement {
  const row = useRowContext('ListRowName')
  return usePart(
    'ListRowName',
    'list-row-name',
    'min-w-list-name-min max-w-list-name-max truncate font-medium text-sm',
    <Bar className="w-40 max-w-full" />,
    { ...props, id: row.kind === 'record' ? row.nameId : undefined },
    true
  )
}

/** One line after the name saying what the item is about; hidden on a narrow list. */
export function ListRowDescription(props: ListRowPartProps): React.ReactElement {
  return usePart(
    'ListRowDescription',
    'list-row-description',
    'min-w-0 flex-1 basis-0 truncate pl-related text-muted-foreground text-sm @max-hide:hidden',
    <Bar className="w-2/3" />,
    props
  )
}

const missingLabel = { unavailable: 'Unavailable', hidden: 'Hidden' } as const

/** Props for {@link ListRowFact}. */
export type ListRowFactProps =
  | (ListRowNarrowPartProps & { missing?: undefined })
  | (Omit<ListRowNarrowPartProps, 'children' | 'render'> & {
      /**
       * `"unavailable"` when the fact failed to load, `"hidden"` when the viewer's role cannot see
       * it. State why, and how to get access, outside the list, once for every fact it replaces.
       */
      missing: keyof typeof missingLabel
    })

function missingFactProps({
  missing,
  className,
  ...props
}: Extract<ListRowFactProps, { missing: string }>): ListRowPartProps {
  return {
    ...props,
    className: cn('text-muted-foreground', className),
    children: <span className="truncate">{missingLabel[missing]}</span>
  }
}

/**
 * Rank 2: one fact about the subject that the list exists to compare, such as a state or a figure.
 * Facts sit at the end of the row in the order given and do not line up down the list; put the
 * fact the caller looks for first last, where it shares the row's right edge. The row holds at
 * most eight. Hold one `status`,
 * `entity`, `figure`, `meter` or `relative-time` in it, or set `missing` when the value cannot be
 * shown.
 */
export function ListRowFact({ narrow = 'keep', ...props }: ListRowFactProps): React.ReactElement {
  const factClass = cn(
    'flex min-w-list-fact-min max-w-list-fact-max items-center justify-end text-sm',
    narrowClass[narrow]
  )
  const partProps = props.missing === undefined ? props : missingFactProps(props)
  return usePart(
    'ListRowFact',
    'list-row-fact',
    factClass,
    <Bar className="w-16" />,
    partProps,
    true
  )
}

type ListGroupContextValue = { nameId: string; isExpanded: boolean }

const ListGroupContext = React.createContext<ListGroupContextValue | null>(null)

function useGroupContext(part: string): ListGroupContextValue {
  const context = React.useContext(ListGroupContext)
  if (context === null) {
    throw new Error(`${part} must be rendered inside a ListGroup.`)
  }
  return context
}

function useGroupPart(part: string): ListGroupContextValue | null {
  const group = React.useContext(ListGroupContext)
  const isLoading = React.useContext(ListRowContext)?.kind === 'loading'
  if (isLoading) {
    return null
  }
  if (group === null) {
    throw new Error(`${part} must be rendered inside a ListGroup.`)
  }
  return group
}

/** Props for {@link ListGroup}. */
export type ListGroupProps = useRender.ComponentProps<'li'> & {
  /** Draws the group's rows; `useListGroup`'s `groupProps` sets it. */
  expanded?: boolean | undefined
}

/**
 * The rows that share one value, such as every record with one status: a `ListGroupHeader`, then
 * a `ListGroupRows` holding the rows. Render groups inside `List` in the order the list's story
 * needs, and hide a group with no rows. Groups do not nest.
 */
export function ListGroup({
  expanded = false,
  render,
  className,
  ...props
}: ListGroupProps): React.ReactElement {
  const nameId = React.useId()

  const element = useRender({
    defaultTagName: 'li',
    render,
    state: { slot: 'list-group', expanded },
    props: mergeProps<'li'>({ className: cn('flex flex-col', className) }, props)
  })

  return (
    <ListGroupContext.Provider value={{ nameId, isExpanded: expanded }}>
      {element}
    </ListGroupContext.Provider>
  )
}

/**
 * The group's header row: a `ListRowSelect`, a `ListGroupTrigger` and a `ListGroupAdd`, in that
 * order. It stays pinned to the top of the scroll area, drawn on the page background; pass the
 * surface's background in `className` when the list sits on another surface.
 */
export function ListGroupHeader({
  render,
  className,
  ...props
}: useRender.ComponentProps<'div'>): React.ReactElement {
  const group = useGroupContext('ListGroupHeader')

  const element = useRender({
    defaultTagName: 'div',
    render,
    state: { slot: 'list-group-header' },
    props: mergeProps<'div'>(
      {
        className: cn(
          rowClass,
          'sticky top-0 z-raised bg-background before:pointer-events-none before:absolute before:inset-0 before:rounded-sm hover:before:bg-state-hover has-[[data-slot=list-group-trigger]:focus-visible]:before:bg-state-hover has-[[data-slot=list-group-trigger]:focus-visible]:before:inset-ring has-[[data-slot=list-group-trigger]:focus-visible]:before:inset-ring-ring/40',
          className
        )
      },
      props
    )
  })

  return (
    <ListRowContext.Provider value={{ kind: 'group', ...group }}>{element}</ListRowContext.Provider>
  )
}

/** Props for {@link ListGroupTrigger}. */
export type ListGroupTriggerProps = Omit<useRender.ComponentProps<'button'>, 'type'>

/**
 * The button that shows or hides the group's rows, holding the group's `ListGroupName` and
 * `ListGroupCount`. It is the header's one focus target; spread `useListGroup`'s
 * `triggerProps` on it for the toggle and the list's keys.
 */
export function ListGroupTrigger({
  render,
  className,
  children,
  ...props
}: ListGroupTriggerProps): React.ReactElement {
  const group = useGroupPart('ListGroupTrigger')
  const button = useRender({
    enabled: group !== null,
    defaultTagName: 'button',
    render,
    state: { slot: 'list-group-trigger' },
    props:
      group === null
        ? {}
        : mergeProps<'button'>(
            {
              type: 'button',
              className: cn(
                linkClass,
                'cursor-pointer text-start outline-none [&>svg]:text-muted-foreground',
                className
              ),

              children: (
                <>
                  <Chevron isExpanded={group.isExpanded} />
                  {children}
                </>
              )
            },
            props
          )
  })

  if (button === null) {
    return (
      <span data-slot="list-group-trigger" className={cn(linkClass, className)}>
        <Chevron isExpanded className="text-muted-foreground/40" />
        {children}
      </span>
    )
  }
  return button
}

function Chevron({ isExpanded, className }: { isExpanded: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={cn(
        'mx-1 size-4 shrink-0 motion-safe:transition-transform',
        isExpanded && 'rotate-90',
        className
      )}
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
  )
}

/** The group's name, which is the accessible name of its rows and its add button. */
export function ListGroupName({
  render,
  className,
  children,
  ...props
}: ListRowPartProps): React.ReactElement {
  const group = useGroupPart('ListGroupName')
  const isLoading = group === null
  return useRender({
    defaultTagName: 'span',
    render: isLoading ? <span /> : render,
    state: { slot: 'list-group-name' },
    props: mergeProps<'span'>(
      {
        id: group?.nameId,
        className: cn('flex min-w-0 items-center font-medium text-sm', className)
      },
      isLoading
        ? { children: loadingContent(children, <Bar className="w-24" />) }
        : { ...props, children }
    )
  })
}

/** The number of rows in the group; it stays while the group is collapsed. */
export function ListGroupCount({
  render,
  className,
  children,
  ...props
}: ListRowPartProps): React.ReactElement {
  const group = useGroupPart('ListGroupCount')
  const isLoading = group === null
  return useRender({
    defaultTagName: 'span',
    render: isLoading ? <span /> : render,
    state: { slot: 'list-group-count' },
    props: mergeProps<'span'>(
      { className: cn('shrink-0 text-muted-foreground text-sm tabular-nums', className) },
      isLoading
        ? { children: loadingContent(children, <Bar className="w-4" />) }
        : { ...props, children }
    )
  })
}

/** Props for {@link ListGroupAdd}. */
export type ListGroupAddProps = Omit<useRender.ComponentProps<'button'>, 'children' | 'type'> &
  ControlLabelProps

/**
 * A button at the end of the header that adds a row to the group; handle `onClick`. It is not a
 * tab stop: Tab on the focused header moves to it. Its accessible name is its `label`, such as
 * "Add", followed by the group's name.
 */
export function ListGroupAdd({
  label,
  shortcut,
  render,
  disabled,
  className,
  ...props
}: ListGroupAddProps): React.ReactElement {
  const group = useGroupContext('ListGroupAdd')
  const labelId = React.useId()

  return (
    <Tooltip>
      <TooltipTrigger
        render={render}
        disabled={disabled}
        {...mergeProps<'button'>(
          {
            tabIndex: -1,
            'aria-labelledby': `${labelId} ${group.nameId}`,
            'aria-keyshortcuts': shortcut,
            className: cn(
              peekClass,
              'cursor-pointer text-muted-foreground opacity-0 outline-none transition-colors hover:bg-state-active hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:opacity-100 group-hover/list-row:opacity-100 group-has-[[data-slot=list-group-trigger]:focus-visible]/list-row:opacity-100',
              className
            )
          },
          props
        )}
        data-slot="list-group-add"
      >
        <span id={labelId} className="sr-only">
          {label}
        </span>
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
          <path
            d="M8 3.5v9M3.5 8h9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The group's rows, drawn only while expanded. Hold one `ListRow` per row. */
export function ListGroupRows({
  render,
  className,
  ...props
}: useRender.ComponentProps<'ul'>): React.ReactElement | null {
  const group = useGroupContext('ListGroupRows')
  const element = useRender({
    defaultTagName: 'ul',
    render,
    state: { slot: 'list-group-rows' },
    props: mergeProps<'ul'>(
      {
        'aria-labelledby': group.nameId,
        className: cn('flex flex-col **:data-[slot=list-row-link]:scroll-mt-11', className)
      },
      props
    )
  })
  return group.isExpanded ? element : null
}

/** Props for {@link ListPeek}. */
export type ListPeekProps = Omit<Popover.Popup.Props, 'initialFocus' | 'finalFocus'> & {
  /** Whether the card is drawn; `useListPeek` sets it. */
  open: boolean
  /** The row the card sits below. */
  anchor: Element | null
  onOpenChange: (open: boolean, details: Popover.Root.ChangeEventDetails) => void
}

/**
 * Peek: a floating card that previews part of the peeked row's page read-only. Render it inside
 * `List`, spread `useListPeek(list)` on it and put the preview of `usePeekValue(peek)` in it.
 * Focus stays on the row, so ↑ ↓ move peek to the next row; Space, Esc or a press outside the list
 * closes it. Pass `aria-label`, and give it the `id` that the rows' `aria-controls` names.
 */
export function ListPeek({
  open,
  anchor,
  onOpenChange,
  className,
  ...props
}: ListPeekProps): React.ReactElement {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="end"
          sideOffset={4}
          className="z-popover"
        >
          <Popover.Popup
            data-slot="list-peek"
            initialFocus={false}
            finalFocus={false}
            render={<Card />}
            className={cn(
              'max-h-(--available-height) w-peek max-w-(--available-width) origin-(--transform-origin) overflow-y-auto bg-popover text-popover-foreground shadow-popover transition-[opacity,scale] duration-quick ease-out data-ending-style:opacity-0 data-ending-style:duration-0 data-starting-style:scale-(--preview-card-enter-scale) data-starting-style:opacity-0 motion-reduce:transition-none',
              className
            )}
            {...props}
          />
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
