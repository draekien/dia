import { Switch as SwitchPrimitive } from '@base-ui/react/switch'
import { Spinner } from '@renderer/components/spinner'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/** Props for {@link Switch}. */
export type SwitchProps = Omit<SwitchPrimitive.Root.Props, 'children'> & {
  /**
   * Set while the change is saving: the thumb draws a Spinner, screen readers hear the switch as
   * busy, and presses are ignored until it clears.
   */
  pending?: boolean
}

const rootClass = cn(
  'group/switch relative inline-flex shrink-0 cursor-pointer items-center gap-related outline-none [--switch-pull:0px]',
  'after:absolute after:inset-x-0 after:top-1/2 after:h-hit-min after:-translate-y-1/2 pointer-coarse:after:h-hit-coarse',
  'motion-safe:not-data-disabled:not-data-readonly:not-data-pending:hover:[--switch-pull:--spacing(0.25)] motion-safe:not-data-disabled:not-data-readonly:not-data-pending:focus-visible:[--switch-pull:--spacing(0.25)]',
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:cursor-default data-pending:cursor-progress'
)

const wordClass = 'col-start-1 row-start-1 text-label text-muted-foreground'

const offWordClass = cn(wordClass, 'group-data-checked/switch:invisible')

const onWordClass = cn(wordClass, 'invisible group-data-checked/switch:visible')

const trackClass = cn(
  'relative h-4 w-7 shrink-0 rounded-full border border-muted-foreground transition-colors duration-quick ease-out',
  'group-focus-visible/switch:outline-2 group-focus-visible/switch:outline-offset-2 group-focus-visible/switch:outline-ring',
  'group-data-checked/switch:border-ring group-data-checked/switch:bg-primary',
  'group-data-disabled/switch:group-data-checked/switch:border-muted-foreground group-data-disabled/switch:group-data-checked/switch:bg-muted-foreground',
  'group-data-readonly/switch:group-data-checked/switch:border-muted-foreground group-data-readonly/switch:group-data-checked/switch:bg-muted-foreground',
  'group-data-disabled/switch:transition-none group-data-readonly/switch:transition-none'
)

const thumbClass = cn(
  'absolute inset-y-0.5 bg-current text-muted-foreground group-data-checked/switch:text-card',
  'transition-[left,right,color,border-radius] duration-quick ease-out motion-reduce:transition-[color]',
  'data-unchecked:left-0.5 data-unchecked:[right:calc(--spacing(3.5)-var(--switch-pull))] motion-safe:data-unchecked:[transition-delay:0s,var(--transition-delay-trail),0s,var(--transition-delay-trail)]',
  'data-unchecked:[border-radius:--spacing(1.25)_calc(--spacing(1.25)+var(--switch-pull))_calc(--spacing(1.25)+var(--switch-pull))_--spacing(1.25)/--spacing(1.25)]',
  'data-checked:right-0.5 data-checked:[left:calc(--spacing(3.5)-var(--switch-pull))] motion-safe:data-checked:[transition-delay:var(--transition-delay-trail),0s,0s,var(--transition-delay-trail)]',
  'data-checked:[border-radius:calc(--spacing(1.25)+var(--switch-pull))_--spacing(1.25)_--spacing(1.25)_calc(--spacing(1.25)+var(--switch-pull))/--spacing(1.25)]',
  'data-disabled:transition-none data-readonly:transition-none',
  'group-data-pending/switch:bg-transparent'
)

/**
 * A switch for a setting that saves as soon as it is pressed, on Base UI Switch. Name it with a
 * `<label>` around it, `aria-label`, or a Base UI `Field.Label`; screen readers hear its state from
 * `aria-checked`, not from the On or Off beside the track. A `readOnly` switch draws a lock before
 * its word. Never put one in a table.
 */
export function Switch({
  className,
  pending = false,
  readOnly = false,
  onCheckedChange,
  ...props
}: SwitchProps): React.ReactElement {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-pending={pending ? '' : undefined}
      aria-busy={pending ? true : undefined}
      readOnly={readOnly}
      onCheckedChange={(checked, eventDetails) => {
        if (pending) {
          eventDetails.cancel()
          return
        }
        onCheckedChange?.(checked, eventDetails)
      }}
      className={className === undefined ? rootClass : cn(rootClass, className)}
      {...props}
    >
      {readOnly ? (
        <svg
          data-slot="switch-lock"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="size-3.5 shrink-0 text-muted-foreground"
        >
          <rect x="3" y="7" width="10" height="7" rx="1.5" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </svg>
      ) : null}
      <span aria-hidden="true" className="grid justify-items-end">
        <span className={offWordClass}>Off</span>
        <span className={onWordClass}>On</span>
      </span>
      <span data-slot="switch-track" className={trackClass}>
        <SwitchPrimitive.Thumb data-slot="switch-thumb" className={thumbClass}>
          {pending ? <Spinner className="absolute inset-0 m-auto size-2.5" /> : null}
        </SwitchPrimitive.Thumb>
      </span>
    </SwitchPrimitive.Root>
  )
}
