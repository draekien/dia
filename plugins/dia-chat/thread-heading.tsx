import type { ReactNode } from 'react'

/**
 * The page heading above the composer of a thread that has no messages yet: pass the question as
 * `children`. The new-thread page and an empty thread both use it.
 */
export function ThreadHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h1 className="text-balance text-center font-semibold text-2xl text-foreground">{children}</h1>
  )
}
