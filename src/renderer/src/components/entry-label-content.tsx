import type { EntryLabel } from '@shared/plugin/entry-label'
import type { ListEntryKey } from '@shared/plugin/list-slot'
import { PluginBoundary } from './plugin-boundary'

/**
 * The text of list entry `entry`, for the owner of list `at` to put inside its button or menu item:
 * `entry.content` when the entry has one, with `entry.label` for assistive technology, else
 * `entry.label`. Shows `entry.label` when `content` throws.
 */
export function EntryLabelContent({
  at,
  entry
}: {
  readonly at: string
  readonly entry: EntryLabel & { readonly key: ListEntryKey }
}) {
  const { content: Content, label } = entry
  if (Content === undefined) return label
  return (
    <PluginBoundary plugin={entry.key.plugin} at={at} resetKey={Content} fallback={() => label}>
      <span aria-hidden className="contents">
        <Content />
      </span>
      <span className="sr-only">{label}</span>
    </PluginBoundary>
  )
}
