import { SingleSlot } from '@shared/plugin/single-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { TriangleAlertIcon } from 'lucide-react'
import { Slot } from '../lib/slots'
import { Button } from './button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from './ui/empty'

/** The buttons beside Try again on a {@link PluginFailed} that is not a `card`. Fill it with `fillSlot`. */
export const PluginFailedActionsSlot = SingleSlot.make('plugin-failed.actions')

const pluginFailedVariants = cva('', {
  variants: {
    size: {
      area: '',
      card: 'items-start gap-1.5 p-0 text-left',
      line: ''
    }
  },
  defaultVariants: { size: 'area' }
})

const reasonOf = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

type PluginFailedProps = VariantProps<typeof pluginFailedVariants> & {
  readonly plugin?: string
  readonly error: unknown
  readonly onRetry: () => void
}

/**
 * Shown in place of a component `plugin` supplied that threw while rendering: names the plugin
 * (omit `plugin` when it is not known which one supplied it), shows the thrown `error`, and offers
 * `onRetry` and, except as a `card`, {@link PluginFailedActionsSlot}. Return it from a
 * `PluginBoundary` fallback. `size` is `area` (the default) where the component filled a region
 * of the window, `card` inside a session rail card, and `line` in a one-line row such as the status
 * bar or the header, where it is one button that names the plugin and calls `onRetry`.
 */
export function PluginFailed({ plugin, error, onRetry, size }: PluginFailedProps) {
  const title =
    plugin === undefined ? 'This failed to show' : `The ${plugin} plugin failed to show this`
  if (size === 'line') {
    const label = `${title}. Try again`
    return (
      <Button variant="ghost" size="sm" aria-label={label} title={label} onClick={onRetry}>
        <TriangleAlertIcon data-icon="inline-start" aria-hidden className="text-destructive" />
        <span className="font-mono font-normal">{plugin}</span>
      </Button>
    )
  }
  const reason = reasonOf(error)
  if (size === 'card') {
    return (
      <Empty className={pluginFailedVariants({ size })}>
        <EmptyTitle className="flex items-center gap-1.5 font-normal text-xs">
          <TriangleAlertIcon aria-hidden className="size-3 shrink-0 text-destructive" />
          {title}
        </EmptyTitle>
        <EmptyDescription title={reason} className="w-full truncate pl-4.5 font-mono text-xs">
          {reason}
        </EmptyDescription>
        <Button variant="inline" className="ml-4.5" onClick={onRetry}>
          Try again
        </Button>
      </Empty>
    )
  }
  return (
    <Empty className={pluginFailedVariants({ size })}>
      <EmptyHeader>
        <EmptyMedia variant="icon" className="bg-destructive/12 text-destructive">
          <TriangleAlertIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription
          title={reason}
          className="w-full rounded-md bg-secondary px-2 py-1.5 text-left font-mono text-xs text-foreground"
        >
          <span className="line-clamp-4 wrap-anywhere">{reason}</span>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-1.5">
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
        <Slot of={PluginFailedActionsSlot}>{null}</Slot>
      </EmptyContent>
    </Empty>
  )
}
