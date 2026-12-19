import { Toast as BaseToast } from '@base-ui/react/toast'
import { Tooltip } from '@base-ui/react/tooltip'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/** The kind of message a toast carries; each draws its own mark. A toast with no type draws `info`. */
export type ToastType = 'info' | 'success' | 'warning' | 'error'

/** Where the toast stack sits on the screen. */
export type ToastPosition =
  | 'top-start'
  | 'top-center'
  | 'top-end'
  | 'bottom-start'
  | 'bottom-center'
  | 'bottom-end'

/** Props for {@link Toast}. */
export type ToastProps = Omit<BaseToast.Viewport.Props, 'children'> & {
  /** Where the stack sits. Defaults to `bottom-end`. */
  position?: ToastPosition
}

const marks: Record<ToastType, React.ReactElement> = {
  info: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 7.25v3.5M8 5.2v.1" />
    </>
  ),
  success: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="m5.5 8.2 1.7 1.7 3.3-3.6" />
    </>
  ),
  warning: (
    <>
      <path d="M8 2.2 14 12.8H2Z" />
      <path d="M8 6.5v3M8 11v.1" />
    </>
  ),
  error: (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="m6 6 4 4m0-4-4 4" />
    </>
  )
}

function toastType(type: string | undefined): ToastType {
  return type === 'success' || type === 'warning' || type === 'error' ? type : 'info'
}

const viewportClass = cn(
  'fixed z-toast w-(--toaster-width) outline-none [--toaster-width:min(var(--spacing-peek),calc(100vw-(--spacing(8))))]',
  'data-[side=bottom]:bottom-4 data-[side=top]:top-4 data-[align=start]:left-4 data-[align=end]:right-4 data-[align=center]:left-1/2 data-[align=center]:-translate-x-1/2',
  'data-[side=bottom]:[--toast-dir:-1] data-[side=top]:[--toast-dir:1]'
)

const rootClass = cn(
  'absolute inset-x-0 z-(--toast-layer) h-(--toast-stack-height) select-none rounded-lg bg-popover text-popover-foreground shadow-popover ring-1 ring-border ring-inset',
  '[--toast-layer:calc(1000-var(--toast-index))] [--toast-scale:calc(max(0,1-var(--toast-index)*0.05))] [--toast-stack-height:var(--toast-frontmost-height,var(--toast-height))]',
  'data-[side=bottom]:bottom-0 data-[side=bottom]:origin-bottom data-[side=top]:top-0 data-[side=top]:origin-top',
  '[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+var(--toast-dir)*(var(--toast-index)*--spacing(2.5)+(1-var(--toast-scale))*var(--toast-stack-height))))_scale(var(--toast-scale))]',
  'data-expanded:h-(--toast-height) data-expanded:[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+var(--toast-dir)*(var(--toast-offset-y)+var(--toast-index)*var(--spacing-related))))]',
  'data-starting-style:opacity-0 data-starting-style:[transform:translateY(calc(var(--toast-dir)*--spacing(-2)))] data-ending-style:opacity-0 data-limited:opacity-0',
  'data-ending-style:not-data-swipe-direction:[transform:translateY(calc(var(--toast-dir)*--spacing(-2)))]',
  'data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-100%))] data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+100%))]',
  'data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-100%))] data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+100%))]',
  'transition-[transform,opacity,height] duration-quick ease-out motion-reduce:transition-opacity',
  'after:absolute after:inset-x-0 after:h-(--spacing-related) data-[side=bottom]:after:top-full data-[side=top]:after:bottom-full',
  'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2'
)

const contentClass = cn(
  'grid grid-cols-[auto_1fr_auto] items-start gap-x-related gap-y-run overflow-hidden p-3',
  'transition-opacity duration-quick ease-out data-behind:opacity-0 data-behind:not-data-expanded:pointer-events-none data-expanded:opacity-100'
)

const buttonClass = cn(
  'relative inline-flex h-hit-min min-w-hit-min shrink-0 cursor-pointer items-center justify-center rounded-sm font-medium text-xs transition-colors duration-quick ease-out hover:bg-foreground/7 hover:text-foreground',
  'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
  'pointer-coarse:after:absolute pointer-coarse:after:-inset-hit-outset'
)

function swipeDirection(position: ToastPosition): BaseToast.Root.Props['swipeDirection'] {
  if (position.endsWith('-end')) return 'right'
  if (position.endsWith('-start')) return 'left'
  return position.startsWith('top') ? 'up' : 'down'
}

function ToastMark({ type }: { type: ToastType }): React.ReactElement {
  return (
    <svg
      data-slot="toast-mark"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-0.5 size-4 text-muted-foreground"
    >
      {marks[type]}
    </svg>
  )
}

function ToastClose(): React.ReactElement {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={300}
        render={
          <BaseToast.Close
            data-slot="toast-close"
            aria-label="Close"
            className={cn(
              buttonClass,
              'col-start-3 row-start-1 -mt-0.5 -mr-1 text-muted-foreground'
            )}
          />
        }
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="size-4"
        >
          <path d="m5 5 6 6m0-6-6 6" />
        </svg>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={4} className="z-toast">
          <Tooltip.Popup className="flex items-center gap-related rounded-sm bg-foreground px-1.5 py-0.5 text-background text-xs">
            Close
            <kbd className="font-sans text-background/70">Esc</kbd>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/**
 * Holds the toasts for everything inside it, on Base UI Toast. Wrap the app once, and render one
 * {@link Toast} inside it. Toasts close after `timeout` ms (5000 by default); pass `timeout: 0` to
 * keep one open until it is closed. Keep `priority` at `"low"` for a toast with an action: Base UI hides a
 * `"high"` toast from screen readers until focus moves into the stack.
 */
export function ToastProvider(props: BaseToast.Provider.Props): React.ReactElement {
  return <BaseToast.Provider {...props} />
}

/**
 * Draws the toasts as one stack in a corner or at the centre of an edge: the newest in front, up to
 * two behind it, spread out while the stack is hovered or focused. F6 moves focus to the stack.
 */
export function Toast({
  position = 'bottom-end',
  className,
  ...props
}: ToastProps): React.ReactElement {
  const { toasts } = BaseToast.useToastManager()
  const [side, align] = position.split('-')
  const swipe = swipeDirection(position)
  return (
    <BaseToast.Portal>
      <BaseToast.Viewport
        data-slot="toast-viewport"
        data-side={side}
        data-align={align}
        className={cn(viewportClass, className)}
        {...props}
      >
        {toasts.map((toast) => (
          <BaseToast.Root
            key={toast.id}
            toast={toast}
            swipeDirection={swipe}
            data-slot="toast"
            data-side={side}
            className={rootClass}
          >
            <BaseToast.Content className={contentClass}>
              <ToastMark type={toastType(toast.type)} />
              <BaseToast.Title className="col-start-2 font-medium text-sm leading-5" />
              <BaseToast.Description className="col-start-2 font-normal text-label text-muted-foreground" />
              <BaseToast.Action
                className={cn(
                  buttonClass,
                  'col-start-2 mt-related justify-self-start bg-foreground/4 px-2 text-foreground'
                )}
              />
              <ToastClose />
            </BaseToast.Content>
          </BaseToast.Root>
        ))}
      </BaseToast.Viewport>
    </BaseToast.Portal>
  )
}

/** Adds, updates and closes toasts from inside a {@link ToastProvider}; Base UI's `useToastManager`. */
// biome-ignore lint/style/useComponentExportOnlyModules: callers add toasts through this hook from inside the provider
export function useToastManager(): ReturnType<typeof BaseToast.useToastManager> {
  return BaseToast.useToastManager()
}
