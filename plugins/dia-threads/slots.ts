import {
  type EntryLabel,
  type ListEntryFields,
  ListSlot,
  ServiceKey,
  SingleSlot
} from '@dia/plugin'
import type { PaneId, Project } from '@dia-plugin/dia-workspace/workspace'
import { type Effect, type Option, Predicate, type Scope } from 'effect'
import type { ComponentType, ReactNode } from 'react'

/**
 * The content of a thread row's button in the sidebar: status dot, name and second line. Drawn by
 * dia-threads for every row, except while the row is being renamed. It is inside a button, so draw
 * nothing interactive. The button has its own accessible name, so added text is not announced.
 */
export const ThreadRowSlot = SingleSlot.make<{ readonly paneId: PaneId }>('threads.row')

/** One entry another plugin adds to a thread row's right-click menu. */
export interface ThreadRowMenuEntry extends ListEntryFields, EntryLabel {
  /** Runs when the user picks the entry on the row of thread `paneId`. */
  readonly onSelect: (thread: { readonly paneId: string }) => void
}

/** The entries added to a thread row's right-click menu, declared by dia-threads. Add one with `addEntry(ctx, ThreadRowMenuSlot, entry)`. */
export const ThreadRowMenuSlot = ListSlot.make<ThreadRowMenuEntry>('threads.row-menu')

/**
 * A plugin whose owned tabs the Meta group lists as thread rows. `owner` is the plugin name that
 * `TabOwner.plugin` carries; `newThreadLabel` is the tooltip and accessible name of the header's
 * `+`, which calls `newThread`. dia-creator is the one source today.
 */
export interface MetaThreadSource extends ListEntryFields {
  readonly owner: string
  readonly newThreadLabel: string
  readonly newThread: () => void
}

/** The Meta group's thread sources, declared by dia-threads. Add one with `addEntry(ctx, MetaThreadSourcesSlot, source)`. */
export const MetaThreadSourcesSlot = ListSlot.make<MetaThreadSource>('threads.metaSources')

/** A section of a project's page in Settings › Projects. `component` draws it for `project`. */
export interface ProjectSettingsSection extends ListEntryFields {
  readonly component: ComponentType<{ readonly project: Project }>
}

/**
 * The sections of a project's page in Settings › Projects, declared by dia-threads and shown in
 * `order`. Add one with `addEntry(ctx, ProjectSettingsSlot, section)`.
 */
export const ProjectSettingsSlot = ListSlot.make<ProjectSettingsSection>('threads.projectSettings')

/** What {@link ArchiveLeftover.renderDetails} is given. */
export interface ArchiveLeftoverProps {
  /** True while `retry` runs. */
  readonly retrying: boolean
  /** Call when the user has removed the cause, so dia retries. */
  readonly onCleared: () => void
  /**
   * While a destructive control is armed, pass the function that disarms it, else `undefined`;
   * Escape then calls it.
   */
  readonly onArmedChange: (disarm: (() => void) | undefined) => void
}

/**
 * Something an archived thread left on disk that the user can act on. An immutable value: a failed
 * retry returns a new one.
 */
export interface ArchiveLeftover {
  /** One line for the toast. */
  readonly summary: string
  /**
   * Removes what is left. `None` when nothing is left; otherwise the leftover to show in place of
   * this one. Never fails.
   */
  readonly retry: Effect.Effect<Option.Option<ArchiveLeftover>>
  /**
   * Draws what is left and what blocks its removal. Render the result in place of this leftover, and
   * give it a new `key` for a new leftover.
   */
  readonly renderDetails: (props: ArchiveLeftoverProps) => ReactNode
}

/** Reports what archiving a thread left on disk. */
export interface ArchiveCheck {
  /**
   * Call before archiving a thread with a worktree; run the result once the archive call has ended,
   * saying whether it succeeded. From the first call until a `None` result the provider does not
   * report this folder itself. A `Some` result means dia-threads shows it. Never fails; `None` when
   * the archive failed or the provider cannot tell.
   */
  readonly watch: (thread: {
    readonly paneId: PaneId
    readonly worktreePath: string
  }) => Effect.Effect<(archived: boolean) => Effect.Effect<Option.Option<ArchiveLeftover>>>
}

/** The registry of {@link ArchiveCheck}s, provided by dia-threads under {@link ArchiveChecksKey}. */
export interface ArchiveChecks {
  /** Registers `check` until the surrounding scope closes. */
  readonly add: (check: ArchiveCheck) => Effect.Effect<void, never, Scope.Scope>
}

const isArchiveChecks = (value: unknown): value is ArchiveChecks =>
  Predicate.hasProperty(value, 'add') && Predicate.isFunction(value.add)

/** The key dia-threads provides its {@link ArchiveChecks} under. */
export const ArchiveChecksKey = ServiceKey.make('threads.archiveChecks', isArchiveChecks)
