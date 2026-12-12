import { toast } from '@dia/renderer-plugin'
import { Effect } from 'effect'

/**
 * Recovers from a failed host call by showing an error toast titled `action`, with the error's
 * message or tag as its description, and logging a warning. Pipe a host call through it.
 */
export const report = (action: string) =>
  Effect.catch((error: { readonly _tag: string; readonly message?: string }) =>
    Effect.sync(() => {
      toast.add({
        title: action,
        description: error.message ?? error._tag,
        type: 'error'
      })
    }).pipe(Effect.andThen(Effect.logWarning(action, { reason: error._tag })))
  )
