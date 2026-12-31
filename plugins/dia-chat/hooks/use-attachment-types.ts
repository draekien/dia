import { callHostWhenServed } from '@dia/renderer-plugin'
import { GetAttachmentTypes } from '@dia-plugin/dia-agent-adapters/calls'
import type { AttachmentType } from '@dia-plugin/dia-agent-adapters/session'
import { Effect } from 'effect'
import { useEffect, useState } from 'react'

/**
 * The file types agent adapter `adapter` (an adapter id) accepts as content blocks, read through
 * the Host when the component mounts and whenever `adapter` changes. Returns an empty list until the answer arrives, and when it cannot be
 * read; with an empty list every attached file is sent as its path.
 */
export function useAttachmentTypes(adapter: string): ReadonlyArray<AttachmentType> {
  const [types, setTypes] = useState<ReadonlyArray<AttachmentType>>([])

  useEffect(() => {
    let current = true
    Effect.runPromise(
      callHostWhenServed('dia-agent-adapters', GetAttachmentTypes, { adapter }).pipe(
        Effect.tapError((error) =>
          Effect.logWarning('Cannot read attachment types', { adapter, reason: error._tag })
        )
      )
    ).then(
      (accepted) => {
        if (current) setTypes(accepted)
      },
      () => undefined
    )
    return () => {
      current = false
    }
  }, [adapter])

  return types
}
