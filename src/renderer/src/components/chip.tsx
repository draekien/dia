import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { CardName, CardSubject } from '@renderer/components/card'
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger
} from '@renderer/components/preview-card'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/tooltip'
import { cn } from '@renderer/lib/cn'
import { cva } from 'class-variance-authority'
import type * as React from 'react'

const toggleClass = [
  '[&[aria-pressed]]:relative [&[aria-pressed]]:cursor-pointer [&[aria-pressed]]:justify-center [&[aria-pressed]]:pointer-coarse:min-w-hit-coarse [&[aria-pressed]]:*:data-[slot=chip-media]:text-current',
  'aria-pressed:border-foreground aria-[pressed=false]:border-control-border aria-[pressed=false]:text-muted-foreground',
  '[&[aria-pressed]]:not-data-disabled:hover:bg-state-active [&[aria-pressed]]:not-data-disabled:hover:text-foreground [&[aria-pressed]]:data-disabled:cursor-not-allowed [&[aria-pressed]]:data-disabled:opacity-50',
  '[&[aria-pressed]]:after:absolute [&[aria-pressed]]:after:inset-x-0 [&[aria-pressed]]:after:top-1/2 [&[aria-pressed]]:after:h-hit-min [&[aria-pressed]]:after:-translate-y-1/2 [&[aria-pressed]]:pointer-coarse:after:h-hit-coarse'
]

const chipVariants = cva(
  'inline-flex h-6 min-w-0 max-w-full shrink items-center gap-1 border border-border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring has-data-[slot=chip-action]:pr-0 has-data-[slot=chip-segment]:gap-0 has-data-[slot=chip-segment]:border-control-border has-data-[slot=chip-segment]:pr-0 has-data-[slot=chip-segment]:*:data-[slot=chip-action]:rounded-s-none has-data-[slot=chip-segment]:*:data-[slot=chip-action]:border-s has-data-[slot=chip-segment]:*:data-[slot=chip-action]:border-control-border has-data-[slot=chip-segment]:*:data-[slot=chip-action]:pointer-coarse:w-hit-coarse has-data-[slot=chip-segment]:*:data-[slot=chip-name]:pe-1.5 has-data-[slot=chip-segment]:*:data-[slot=chip-name]:text-muted-foreground',
  {
    variants: {
      shape: {
        pill: 'rounded-full has-data-[slot=avatar]:pl-1 *:data-[slot=chip-action]:rounded-full',
        badge: 'rounded-sm'
      }
    }
  }
)

/** Props for {@link Chip}. */
export type ChipProps = useRender.ComponentProps<'span'> & {
  shape?: 'pill' | 'badge'
}

/**
 * One value of a property that holds several, such as one of a record's labels. Put a chip inside a
 * `PreviewCardTrigger` to say more about its value, or render it as a trigger with `render`, such
 * as `render={<Popover.Trigger nativeButton={false} />}`.
 *
 * Render a badge chip as a Base UI `Toggle`, `shape="badge" render={<Toggle value="owner" />}`, for a
 * choice that is on or off. Give it a `ChipMedia` icon that changes with the state, such as an eye
 * and a struck-through eye, so the state is never colour alone, and put a run of them in a
 * `ToggleGroup` with `multiple`.
 */
export function Chip({
  render,
  shape = 'pill',
  className,
  ...props
}: ChipProps): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'chip', shape },
    props: mergeProps<'span'>(
      { className: cn(chipVariants({ shape }), toggleClass, className) },
      props
    )
  })
}

/** The value in words, such as "Security"; it truncates when the chip is narrower than its text. */
export function ChipName({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'chip-name' },
    props: mergeProps<'span'>({ className: cn('min-w-0 truncate', className) }, props)
  })
}

/**
 * One icon, or an `Avatar` for a person, before the `ChipName`. It is hidden from screen readers:
 * the name says what the value is. Never a colour dot alone.
 */
export function ChipMedia({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'chip-media' },
    props: mergeProps<'span'>(
      {
        'aria-hidden': true,
        className: cn(
          'flex size-3.5 shrink-0 items-center justify-center text-muted-foreground has-data-[slot=avatar]:size-4 *:data-[slot=avatar]:[--avatar-size:--spacing(4)] [&_svg]:size-full',
          className
        )
      },
      props
    )
  })
}

/** Props for {@link ChipSegment}. */
export type ChipSegmentProps = Omit<useRender.ComponentProps<'button'>, 'aria-label'> &
  Readonly<{
    /** The choice in words, such as "includes any of", when the segment draws a symbol such as ∪; read by screen readers and shown in a tooltip. */
    label?: string
    /** The key that opens the choice, in `aria-keyshortcuts` syntax; shown in the tooltip after `label`. */
    shortcut?: string | undefined
  }>

/**
 * One part of a filter chip that opens a choice, such as its operator or its value. Render it as a
 * trigger, such as `<Menu.Trigger render={<ChipSegment />}>`. Give the chip that holds it
 * `role="group"` and an `aria-label` such as "Label filter"; its own `ChipName` names the property.
 * Given a `label`, draw the symbol as an `svg` with `aria-hidden`, and list each symbol beside its
 * word in the menu it opens.
 */
export function ChipSegment({
  label,
  shortcut,
  type = 'button',
  render,
  className,
  children,
  ...props
}: ChipSegmentProps): React.ReactElement {
  const segment = useRender({
    defaultTagName: 'button',
    render,
    state: { slot: 'chip-segment' },
    props: mergeProps<'button'>(
      {
        type,
        'aria-label': label,
        'aria-keyshortcuts': shortcut,
        className: cn(
          'relative inline-flex h-5.5 min-w-hit-min pointer-coarse:min-w-hit-coarse items-center justify-center gap-1 whitespace-nowrap border-control-border border-s px-1.5 text-muted-foreground last:rounded-e-sm enabled:cursor-pointer enabled:hover:bg-state-active enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:size-3.5 data-popup-open:bg-state-active data-popup-open:text-foreground [&_[data-slot=chip-name]]:text-foreground',
          'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
          'after:absolute after:inset-x-0 after:top-1/2 after:h-hit-min after:-translate-y-1/2 pointer-coarse:after:h-hit-coarse',
          className
        ),
        children
      },
      props
    )
  })
  if (label === undefined) {
    return segment
  }
  return (
    <Tooltip>
      <TooltipTrigger render={segment} />
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Props for {@link ChipAction}. */
export type ChipActionProps = Omit<useRender.ComponentProps<'button'>, 'aria-label'> &
  Readonly<{
    /** The action and the value it acts on, such as "Remove Security"; read by screen readers and shown in a tooltip. */
    label: string
    /** The action's key, in `aria-keyshortcuts` syntax, such as "Backspace"; shown in the tooltip after `label`. */
    shortcut?: string | undefined
  }>

/**
 * An icon button after the `ChipName`, drawing an × unless given another icon. A run of chips
 * holding it sets `pointer-coarse:gap-y-hit-coarse-gap` so stacked hit areas stay apart. Never put it
 * in a chip that is itself a button or link, and never on a row's chips at rest.
 */
export function ChipAction({
  label,
  shortcut,
  type = 'button',
  render,
  className,
  children,
  ...props
}: ChipActionProps): React.ReactElement {
  const action = useRender({
    defaultTagName: 'button',
    render,
    state: { slot: 'chip-action' },
    props: mergeProps<'button'>(
      {
        type,
        'aria-label': label,
        'aria-keyshortcuts': shortcut,
        className: cn(
          'relative inline-flex size-5.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground enabled:cursor-pointer enabled:hover:bg-state-active enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:size-3',
          'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
          'after:absolute after:top-1/2 after:left-1/2 after:size-hit-min after:-translate-1/2 pointer-coarse:after:size-hit-coarse',
          className
        )
      },
      props
    )
  })
  return (
    <Tooltip>
      <TooltipTrigger render={action}>
        {children ?? (
          <svg
            viewBox="0 0 12 12"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M3 3l6 6M9 3l-6 6" strokeLinecap="round" />
          </svg>
        )}
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Props for {@link ChipMore}. */
export type ChipMoreProps = Omit<React.ComponentProps<typeof PreviewCardTrigger>, 'children'> &
  Readonly<{
    values: ReadonlyArray<string>
    /** The property's noun in each plural form, such as `{ one: "label", other: "labels" }`. */
    noun: Readonly<{ one: string; other: string }>
    shape?: ChipProps['shape']
  }>

/**
 * The chip that ends a run in place of the values it does not draw. Screen readers hear "2 more
 * labels: Audit, Compliance"; its hover card draws each value as a chip. Draws nothing when `values`
 * is empty. Other props go to its `PreviewCardTrigger`.
 */
export function ChipMore({
  values,
  noun,
  shape = 'pill',
  className,
  ...props
}: ChipMoreProps): React.ReactElement | null {
  if (values.length === 0) {
    return null
  }
  const count = `${values.length} more ${values.length === 1 ? noun.one : noun.other}`
  const names = values.join(', ')
  return (
    <PreviewCard>
      <PreviewCardTrigger
        className={cn(shape === 'pill' ? 'rounded-full' : 'rounded-sm', className)}
        {...props}
      >
        <Chip shape={shape} className="tabular-nums">
          <span aria-hidden="true">+{values.length}</span>
          <span className="sr-only">
            {count}: {names}
          </span>
        </Chip>
      </PreviewCardTrigger>
      <PreviewCardContent>
        <CardSubject>
          <CardName>{count}</CardName>
        </CardSubject>
        <span className="flex flex-wrap gap-related">
          {values.map((value) => (
            <Chip key={value} shape={shape}>
              <ChipName>{value}</ChipName>
            </Chip>
          ))}
        </span>
      </PreviewCardContent>
    </PreviewCard>
  )
}
