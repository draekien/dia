import { ListRowName, ListRowSubject } from '@dia/renderer-plugin'
import type { ReactNode } from 'react'

/** The subject of a plugin or marketplace row. Its name wraps onto more lines and is never cut off. */
export function RowName({ children }: { readonly children: ReactNode }) {
  return (
    <ListRowSubject className="min-w-list-name-min">
      <ListRowName className="break-words whitespace-normal">{children}</ListRowName>
    </ListRowSubject>
  )
}

/**
 * The full-width text under a row, such as a plugin's description or errors. Render it as the last
 * child of a `ListRow` that has `className="flex-wrap"`.
 */
export function RowDetail({ children }: { readonly children: ReactNode }) {
  return <div className="-mt-1.5 min-w-0 basis-full px-1 pb-2">{children}</div>
}
