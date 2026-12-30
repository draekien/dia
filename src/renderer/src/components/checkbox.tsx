import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/** Props for {@link Checkbox}. */
export type CheckboxProps = Omit<CheckboxPrimitive.Root.Props, 'children'>

const checkPath = 'M3.5 8.5 L6.5 11.5 L12.5 4.5'
const mixedPath = 'M4 8 L8 8 L12 8'

const boxClass = cn(
  'group/checkbox relative inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-checkbox [corner-shape:squircle] border border-control-border bg-background text-primary-foreground outline-none transition-colors duration-quick ease-out',
  'after:absolute after:top-1/2 after:left-1/2 after:size-hit-min after:-translate-1/2 pointer-coarse:after:size-hit-coarse',
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
  'not-data-checked:not-data-indeterminate:not-data-disabled:not-data-readonly:not-aria-invalid:hover:border-muted-foreground',
  'aria-invalid:not-data-checked:not-data-indeterminate:border-destructive',
  'data-checked:border-ring data-checked:bg-primary data-indeterminate:border-ring data-indeterminate:bg-primary',
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 data-disabled:transition-none data-readonly:cursor-default data-readonly:transition-none',
  'data-disabled:data-checked:border-muted-foreground data-disabled:data-checked:bg-muted-foreground data-disabled:data-checked:text-background',
  'data-disabled:data-indeterminate:border-muted-foreground data-disabled:data-indeterminate:bg-muted-foreground data-disabled:data-indeterminate:text-background',
  'data-readonly:data-checked:border-muted-foreground data-readonly:data-checked:bg-muted-foreground data-readonly:data-checked:text-background',
  'data-readonly:data-indeterminate:border-muted-foreground data-readonly:data-indeterminate:bg-muted-foreground data-readonly:data-indeterminate:text-background'
)

const markClass = cn(
  'fill-none stroke-current stroke-2 opacity-0 [stroke-dasharray:1] [stroke-dashoffset:1] [stroke-linecap:round] [stroke-linejoin:round] transition-[stroke-dashoffset,opacity,d] duration-quick ease-out',
  'group-data-checked/checkbox:opacity-100 group-data-checked/checkbox:[stroke-dashoffset:0] group-data-indeterminate/checkbox:opacity-100 group-data-indeterminate/checkbox:[stroke-dashoffset:0]',
  'group-data-disabled/checkbox:transition-none group-data-readonly/checkbox:transition-none',
  'motion-reduce:[stroke-dashoffset:0] motion-reduce:transition-opacity'
)

/**
 * A checkbox on Base UI Checkbox. Name it with a `<label>` around it, `aria-label`, or a Base UI
 * `Field.Label`. Pair `aria-invalid` with a `Field.Error` saying what is wrong, as the edge alone
 * does not reach a screen reader. The destructive edge shows only on an unchecked box, so clear
 * `aria-invalid` once the box no longer holds an error.
 */
export function Checkbox({
  className,
  indeterminate,
  ...props
}: CheckboxProps): React.ReactElement {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      indeterminate={indeterminate}
      className={cn(boxClass, className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator keepMounted className="flex">
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3 overflow-visible">
          <path
            pathLength={1}
            d={indeterminate === true ? mixedPath : checkPath}
            className={markClass}
          />
        </svg>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}
