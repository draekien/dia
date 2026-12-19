import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cn } from '@renderer/lib/cn'
import * as React from 'react'

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'

/** A button's look: a variant with a size, or `inline` or `hero`, which take no size. */
export type ButtonLook =
  | { variant?: ButtonVariant | undefined; size?: 'sm' | 'md' | 'icon-sm' | 'icon' | undefined }
  | { variant: 'inline' | 'hero'; size?: undefined }

type ButtonNaming =
  | {
      size: 'icon-sm' | 'icon'
      /** Names an icon-only button; wrap it in a tooltip that shows the same words and its key. */
      'aria-label': string
    }
  | { size?: 'sm' | 'md' | undefined }

type DistributiveOmit<TProps, TKey extends PropertyKey> = TProps extends unknown
  ? Omit<TProps, TKey>
  : never

type PlainButtonProps = Omit<ButtonPrimitive.Props, 'className'> &
  ButtonLook &
  ButtonNaming & {
    className?: string | undefined
    /**
     * Set while the action runs: the label shimmers, screen readers hear the button as busy, it
     * keeps focus and ignores presses. Announce the work in a polite live region beside it.
     * The shimmer copies the label's text twice more into the DOM, hidden from screen readers, so
     * query a loading button by its role and name, not by its text.
     */
    loading?: boolean | undefined
  }

const baseClass = cn(
  'group/button relative isolate inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-sm border border-transparent font-medium select-none',
  'focus-visible:z-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 data-loading:cursor-progress data-loading:opacity-100',
  '[&_svg]:pointer-events-none [&_svg]:shrink-0'
)

const contentClass = 'inline-flex items-center gap-related'

const coarseOutsetClass = 'pointer-coarse:after:absolute pointer-coarse:after:-inset-hit-outset'

const sizeClass = {
  sm: cn(
    'h-6 px-2 text-label has-data-[icon=inline-start]:ps-1.5 has-data-[icon=inline-end]:pe-1.5 has-data-[slot=button-count]:pe-1.5 [&_svg]:size-3.5',
    coarseOutsetClass
  ),
  md: 'h-8 px-3 text-body has-data-[icon=inline-start]:ps-2.5 has-data-[icon=inline-end]:pe-2.5 has-data-[slot=button-count]:pe-2.5 pointer-coarse:h-hit-coarse [&_[data-slot=button-count]]:ms-1 [&_svg]:size-4',
  'icon-sm': cn('size-6 [&_svg]:size-3.5', coarseOutsetClass),
  icon: 'size-8 pointer-coarse:size-hit-coarse [&_svg]:size-4',
  hero: 'h-10 px-5 font-semibold font-stretch-semi-expanded text-body has-data-[icon=inline-start]:ps-4 has-data-[icon=inline-end]:pe-4 has-data-[slot=button-count]:pe-4 pointer-coarse:h-hit-coarse [&_[data-slot=button-count]]:ms-1 [&_svg]:size-4',
  inline:
    'h-auto border-0 p-0 underline decoration-current/30 underline-offset-4 hover:decoration-current after:absolute after:inset-x-0 after:top-1/2 after:h-hit-min after:-translate-y-1/2 pointer-coarse:after:h-hit-coarse [&_svg]:size-4'
} as const

const primaryClass = 'border-ring bg-primary text-primary-foreground'

const variantClass = {
  primary: primaryClass,
  secondary: 'border-control-border bg-secondary text-secondary-foreground',
  outline: 'border-control-border text-foreground',
  ghost: 'text-foreground',
  destructive: 'border-destructive text-destructive',
  hero: primaryClass,
  inline: ''
} as const

/**
 * The classes of a button with this look, for an `<a>` that navigates but looks like a button.
 * Set `data-slot="button"` and `data-variant` on the link too, so it takes the hover and press
 * layers.
 */
// biome-ignore lint/style/useComponentExportOnlyModules: links that look like buttons take their classes from this function
export function buttonClass({ variant = 'primary', size }: ButtonLook = {}): string {
  return lookClass(variant, size)
}

function lookClass(
  variant: keyof typeof variantClass,
  size: 'sm' | 'md' | 'icon-sm' | 'icon' | undefined
): string {
  const look = variant === 'inline' || variant === 'hero' ? variant : (size ?? 'md')
  return cn(baseClass, sizeClass[look], variantClass[variant])
}

function setPressed(element: HTMLElement, isPressed: boolean): void {
  element.toggleAttribute('data-button-pressed', isPressed)
}

function clearPress(element: HTMLElement): void {
  setPressed(element, false)
  element.removeAttribute('data-press-origin')
}

function copyLabel(content: HTMLElement, shimmer: Element): void {
  const label = [...content.childNodes].filter((node) => node !== shimmer)
  for (const copy of shimmer.querySelectorAll('[data-slot=button-shimmer-label]')) {
    copy.replaceChildren(...label.map((node) => node.cloneNode(true)))
    for (const element of copy.querySelectorAll('[id]')) {
      element.removeAttribute('id')
    }
  }
}

function useShimmerCopies(isLoading: boolean): React.RefObject<HTMLSpanElement | null> {
  const contentRef = React.useRef<HTMLSpanElement>(null)

  React.useLayoutEffect(() => {
    const content = contentRef.current
    const shimmer = content?.querySelector('[data-slot=button-shimmer]')
    if (!isLoading || content == null || shimmer == null) {
      return
    }
    copyLabel(content, shimmer)
    const observer = new MutationObserver((records) => {
      if (records.some((record) => !shimmer.contains(record.target))) {
        copyLabel(content, shimmer)
      }
    })
    observer.observe(content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true
    })
    return () => observer.disconnect()
  }, [isLoading])

  return contentRef
}

function PlainButton({
  variant = 'primary',
  size,
  loading = false,
  disabled = false,
  focusableWhenDisabled = false,
  className,
  children,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  ...props
}: PlainButtonProps): React.ReactElement {
  const isInteractive = !disabled && !loading && variant !== 'inline'
  const contentRef = useShimmerCopies(loading)

  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-loading={loading ? '' : undefined}
      aria-busy={loading ? true : undefined}
      disabled={disabled || loading}
      focusableWhenDisabled={loading ? true : focusableWhenDisabled}
      className={cn(lookClass(variant, size), className)}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        const element = event.currentTarget
        if (event.buttons === 0) {
          element.removeAttribute('data-press-origin')
        } else if (isInteractive && element.hasAttribute('data-press-origin')) {
          setPressed(element, true)
        }
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        const element = event.currentTarget
        setPressed(element, false)
        if (event.buttons === 0) {
          element.removeAttribute('data-press-origin')
        }
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        const element = event.currentTarget
        if (
          typeof element.hasPointerCapture === 'function' &&
          element.hasPointerCapture(event.pointerId)
        ) {
          element.releasePointerCapture(event.pointerId)
        }
        if (isInteractive && event.button === 0) {
          setPressed(element, true)
          element.setAttribute('data-press-origin', '')
          document.addEventListener(
            'pointerup',
            () => element.removeAttribute('data-press-origin'),
            {
              once: true
            }
          )
        }
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event)
        clearPress(event.currentTarget)
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event)
        clearPress(event.currentTarget)
      }}
      {...props}
    >
      {variant === 'hero' ? <span data-slot="button-streak" aria-hidden="true" /> : null}
      <span ref={contentRef} data-slot="button-content" className={contentClass}>
        {children}
        {loading ? (
          <span data-slot="button-shimmer" aria-hidden="true" inert>
            <span data-slot="button-shimmer-window">
              {(['base', 'band'] as const).map((tone) => (
                <span key={tone} data-slot={`button-shimmer-${tone}`}>
                  <span data-slot="button-shimmer-label" className={contentClass} />
                </span>
              ))}
            </span>
          </span>
        ) : null}
      </span>
    </ButtonPrimitive>
  )
}

/** Props for {@link ButtonCount}. */
export type ButtonCountProps = {
  icon: React.ReactElement
  value: number
  /** The unit screen readers hear after the full value, such as `stars`; singular when the value is 1. */
  unit: string
  /** The locale the value is formatted in; pass the page's locale so server and browser agree. */
  locale?: string | undefined
}

const compactFrom = 10000
const formats = new Map<string, readonly [Intl.NumberFormat, Intl.NumberFormat]>()

function formatsFor(locale: string): readonly [Intl.NumberFormat, Intl.NumberFormat] {
  const cached = formats.get(locale)
  if (cached !== undefined) {
    return cached
  }
  const created = [
    new Intl.NumberFormat(locale),
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  ] as const
  formats.set(locale, created)
  return created
}

/** A count after a button's label: an icon, then the value, compact from 10,000. */
export function ButtonCount({
  icon,
  value,
  unit,
  locale = 'en'
}: ButtonCountProps): React.ReactElement {
  const [standardFormat, compactFormat] = formatsFor(locale)
  const full = standardFormat.format(value)
  const shown = value >= compactFrom ? compactFormat.format(value) : full

  return (
    <>
      {' '}
      <span
        data-slot="button-count"
        className="inline-flex items-center gap-1 font-normal tabular-nums"
      >
        <span
          aria-hidden="true"
          className="inline-flex text-current/55 transition-colors duration-quick ease-out group-hover/button:text-current"
        >
          {icon}
        </span>
        <span aria-hidden="true">{shown}</span>
        <span className="sr-only">
          {full} {unit}
        </span>
      </span>
    </>
  )
}

const armTimeout = 4000

type Arm = 'idle' | 'armed' | 'armed-until-blur'

function useArmed(timeout: number): {
  isArmed: boolean
  arm: (event: React.MouseEvent) => void
  disarm: () => void
} {
  const [arm, setArm] = React.useState<Arm>('idle')
  React.useEffect(() => {
    if (arm !== 'armed') {
      return
    }
    const timer = window.setTimeout(() => setArm('idle'), timeout)
    return () => window.clearTimeout(timer)
  }, [arm, timeout])
  return {
    isArmed: arm !== 'idle',
    arm: (event) => setArm(event.detail > 0 ? 'armed' : 'armed-until-blur'),
    disarm: () => setArm('idle')
  }
}

function isRepeatedActivation(event: React.KeyboardEvent): boolean {
  return event.repeat && (event.key === 'Enter' || event.key === ' ')
}

function armedClass(variant: ButtonLook['variant']): string {
  return variant === 'destructive'
    ? 'border-destructive bg-destructive text-background'
    : variantClass.primary
}

function ArmedLabel({
  isArmed,
  label,
  confirmLabel
}: {
  isArmed: boolean
  label: React.ReactNode
  confirmLabel: string
}): React.ReactElement {
  return (
    <span className="grid justify-items-center">
      <span aria-hidden={isArmed} className={cn('col-start-1 row-start-1', isArmed && 'invisible')}>
        {label}
      </span>
      <span
        aria-hidden={!isArmed}
        className={cn('col-start-1 row-start-1', !isArmed && 'invisible')}
      >
        {confirmLabel}
      </span>
    </span>
  )
}

type ConfirmProps = DistributiveOmit<PlainButtonProps, 'onClick' | 'loading'> & {
  /**
   * The question the button asks, such as `Void 2 invoices?`: a confirm button shows it after the
   * first press, and a hold button shows it when a screen reader clicks, since it cannot hold.
   */
  confirmLabel: string
  onConfirm: () => void
  /** How long, in milliseconds, the question stays before the button stops asking. */
  timeout?: number | undefined
}

function ConfirmBehaviour({
  confirmLabel,
  onConfirm,
  timeout = armTimeout,
  children,
  className,
  onKeyDown,
  onBlur,
  ...props
}: ConfirmProps): React.ReactElement {
  const { isArmed, arm, disarm } = useArmed(timeout)

  return (
    <>
      <PlainButton
        {...props}
        className={cn(className, isArmed && armedClass(props.variant))}
        onClick={(event) => {
          if (!isArmed) {
            arm(event)
            return
          }
          if (event.detail > 1) {
            return
          }
          disarm()
          onConfirm()
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (isRepeatedActivation(event)) {
            event.preventDefault()
          }
          if (isArmed && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            disarm()
          }
        }}
        onBlur={(event) => {
          onBlur?.(event)
          disarm()
        }}
      >
        <ArmedLabel isArmed={isArmed} label={children} confirmLabel={confirmLabel} />
      </PlainButton>
      <span role="status" className="sr-only">
        {isArmed ? confirmLabel : ''}
      </span>
    </>
  )
}

type HoldProps = DistributiveOmit<PlainButtonProps, 'onClick' | 'loading'> & {
  onHold: () => void
  confirmLabel: string
}

const holdFallback = 1200
const drainFallback = 150

function readDuration(element: HTMLElement, token: string, fallback: number): number {
  const text = getComputedStyle(element).getPropertyValue(token).trim()
  const value = Number.parseFloat(text)
  if (Number.isNaN(value)) {
    return fallback
  }
  return text.endsWith('s') && !text.endsWith('ms') ? value * 1000 : value
}

function HoldBehaviour({
  onHold,
  confirmLabel,
  children,
  className,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onKeyDown,
  onKeyUp,
  onBlur,
  ...props
}: HoldProps): React.ReactElement {
  const fillRef = React.useRef<HTMLSpanElement>(null)
  const holdRef = React.useRef<{
    timer: number
    animation: Animation | null
    duration: number
    drain: number
  } | null>(null)
  const isKeyPressRef = React.useRef(false)
  const { isArmed, arm, disarm } = useArmed(armTimeout)

  React.useEffect(
    () => () => {
      if (holdRef.current !== null) {
        window.clearTimeout(holdRef.current.timer)
      }
    },
    []
  )

  function startHold(element: HTMLElement) {
    if (holdRef.current !== null || props.disabled) {
      return
    }
    const fill = fillRef.current
    const duration = readDuration(fill ?? element, '--button-hold', holdFallback)
    const animation =
      fill !== null && typeof fill.animate === 'function'
        ? fill.animate([{ scale: '0 1' }, { scale: '1 1' }], { duration, fill: 'forwards' })
        : null
    const timer = window.setTimeout(() => {
      holdRef.current = null
      animation?.cancel()
      onHold()
    }, duration)
    holdRef.current = {
      timer,
      animation,
      duration,
      drain: readDuration(element, '--transition-duration-quick', drainFallback)
    }
  }

  function endHold() {
    const hold = holdRef.current
    if (hold === null) {
      return
    }
    window.clearTimeout(hold.timer)
    hold.animation?.updatePlaybackRate(-hold.duration / hold.drain)
    holdRef.current = null
  }

  return (
    <>
      <PlainButton
        {...props}
        className={cn(className, isArmed && armedClass(props.variant))}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          if (event.button === 0) {
            startHold(event.currentTarget)
          }
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event)
          endHold()
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event)
          endHold()
        }}
        onPointerCancel={(event) => {
          onPointerCancel?.(event)
          endHold()
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (isArmed && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            disarm()
            return
          }
          if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
            event.preventDefault()
            isKeyPressRef.current = true
            startHold(event.currentTarget)
          }
        }}
        onKeyUp={(event) => {
          onKeyUp?.(event)
          if (event.key === ' ' || event.key === 'Enter') {
            endHold()
            window.setTimeout(() => {
              isKeyPressRef.current = false
            })
          }
        }}
        onBlur={(event) => {
          onBlur?.(event)
          endHold()
          disarm()
          isKeyPressRef.current = false
        }}
        onClick={(event) => {
          if (event.detail > 0 || isKeyPressRef.current) {
            return
          }
          if (isArmed) {
            disarm()
            onHold()
            return
          }
          arm(event)
        }}
      >
        <span ref={fillRef} data-slot="hold-button-fill" aria-hidden="true" />
        <ArmedLabel isArmed={isArmed} label={children} confirmLabel={confirmLabel} />
      </PlainButton>
      <span role="status" className="sr-only">
        {isArmed ? confirmLabel : ''}
      </span>
    </>
  )
}

/** Props for {@link Button}; `behaviour` decides which action callback it takes. */
export type ButtonProps =
  | (PlainButtonProps & {
      /**
       * `default` runs `onClick` on each press. `hold` runs `onHold` only after the button is held
       * for `--transition-duration-hold`: the fill grows from left to right while the pointer,
       * Space or Enter is held, and drains if released early or dragged off; name the hold in the
       * label, such as `Hold to void`. `confirm` shows `confirmLabel` in the same width on the
       * first press and runs `onConfirm` on the second; Esc, moving focus away or `timeout` stop
       * the asking, and the question is announced. Keep it the same for the button's lifetime:
       * changing it remounts the button and drops focus.
       */
      behaviour?: 'default' | undefined
      onHold?: never
      onConfirm?: never
      confirmLabel?: never
      timeout?: never
    })
  | (HoldProps & { behaviour: 'hold' })
  | (ConfirmProps & { behaviour: 'confirm' })

/**
 * A button on Base UI Button. Mark a leading icon `data-icon="inline-start"` and a trailing one
 * `data-icon="inline-end"` so the padding on that side trims to the icon. Releasing the pointer
 * off the button runs nothing. Set `behaviour` to `hold` or `confirm` for an action that cannot
 * be undone. Render a link that looks like a button as an `<a>`, never through `render`.
 */
export function Button(props: ButtonProps): React.ReactElement {
  switch (props.behaviour) {
    case 'hold': {
      const { behaviour: _behaviour, ...hold } = props
      return <HoldBehaviour {...hold} />
    }
    case 'confirm': {
      const { behaviour: _behaviour, ...confirm } = props
      return <ConfirmBehaviour {...confirm} />
    }
    case 'default':
    case undefined: {
      const { behaviour: _behaviour, ...plain } = props
      return <PlainButton {...plain} />
    }
    default:
      throw new Error(`Button has no behaviour named ${String(props satisfies never)}.`)
  }
}
