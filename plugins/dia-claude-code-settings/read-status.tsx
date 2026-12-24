import { Button, Skeleton } from '@dia/renderer-plugin'
import type { Read } from './hooks/use-claude-plugins'

/** Why a read failed, with a button that reads again. Renders nothing while it has not failed. */
export function ReadFailure({ read }: { readonly read: Read<unknown> }) {
  if (read.error === undefined) return null
  return (
    <div role="alert" className="flex flex-col items-start gap-2 text-xs">
      <p className="break-words whitespace-pre-wrap text-destructive">{read.error}</p>
      <Button size="sm" variant="outline" loading={read.loading} onClick={read.refresh}>
        Try again
      </Button>
    </div>
  )
}

/** Stands in for a list that has not arrived; renders nothing once the read failed. */
export function ReadPending({ read }: { readonly read: Read<unknown> }) {
  if (read.value !== undefined || read.error !== undefined) return null
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-4 w-64 max-w-full" />
    </div>
  )
}
