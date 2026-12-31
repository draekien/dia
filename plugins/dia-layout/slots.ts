import { type EntryLabel, ListSlot, SingleSlot } from '@dia/plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import type { Atom } from 'effect/reactivity'
import type { ComponentType } from 'react'

/** The sidebar column. The threads plugin fills it. */
export const SidebarSlot = SingleSlot.make('layout.sidebar')

/** The content area below the header row, drawn while no page is open. */
export const MainSlot = SingleSlot.make('layout.main')

/** The content of the header row beside the sidebar toggle, drawn for every view. */
export const HeaderSlot = SingleSlot.make('layout.header')

/**
 * The visible thread, or the new thread being written. The chat plugin fills it. Read what is
 * visible with the `view` and `workspace` atoms of `WorkspaceUi`. `openedFromNewThread` is true for a thread the user
 * started on the new-thread page just before, so its filler can focus the composer.
 */
export const ThreadSlot = SingleSlot.make<{ readonly openedFromNewThread: boolean }>(
  'layout.thread'
)

/** A button at the right of the header row. */
export interface HeaderAction {
  readonly id: string
  readonly order: number
  /**
   * Draws the button. `paneId` is the thread in view, or undefined on a page and the new-thread
   * page: render null there when the button acts on a thread.
   */
  readonly component: ComponentType<{ readonly paneId: PaneId | undefined }>
}

/** The header row's buttons, declared by the layout plugin and shown in `order` before the window status. Add one with `addEntry(ctx, HeaderActionsSlot, action)`. */
export const HeaderActionsSlot = ListSlot.make<HeaderAction>('layout.headerActions')

/** An item of the window status at the right of the header row. `component` draws the whole item, or nothing while it has nothing to report. */
export interface WindowStatusEntry {
  readonly id: string
  readonly order: number
  readonly component: ComponentType
}

/** The header row's window status items, declared by the layout plugin and shown in `order` at the right end of the row. Add one with `addEntry(ctx, WindowStatusSlot, entry)`. */
export const WindowStatusSlot = ListSlot.make<WindowStatusEntry>('layout.windowStatus')

/** An item drawn after the header's breadcrumb for the thread in view. */
export interface BreadcrumbEntry {
  readonly id: string
  readonly order: number
  /** Draws the whole item for the thread `paneId`, or null while it has nothing to show. */
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

/** The items after the header's breadcrumb, declared by the layout plugin and shown in `order` while a thread is in view. Add one with `addEntry(ctx, BreadcrumbsSlot, entry)`. */
export const BreadcrumbsSlot = ListSlot.make<BreadcrumbEntry>('layout.breadcrumbs')

/** A page in the content area, listed in the sidebar. `label` is the sidebar entry's text, unless it has `content`, and the header's breadcrumb; `component` draws the page body and receives the `target` the page was opened with (`WorkspaceActions.openPage`), or undefined. */
export interface Page extends EntryLabel {
  readonly id: string
  readonly order: number
  readonly icon: ComponentType<{ readonly className?: string }>
  readonly component: ComponentType<{ readonly target: string | undefined }>
  /**
   * An atom naming the tab (by pane id) the sidebar entry stands for, or null. While it names a
   * tab, the entry selects that tab and shows its status instead of opening `component`.
   */
  readonly tab?: Atom.Atom<string | null>
}

/** The content area's pages, declared by the layout plugin. Add a page with `addEntry(ctx, PagesSlot, page)`. */
export const PagesSlot = ListSlot.make<Page>('layout.pages')

/** A section of the sidebar, drawn below the pages and above the project groups. */
export interface SidebarSection {
  readonly id: string
  readonly order: number
  /** Draws the section; `iconMode` is true while the sidebar is collapsed to its rail. */
  readonly component: ComponentType<{ readonly iconMode: boolean }>
}

/** The sidebar's sections, declared by the layout plugin. Add one with `addEntry(ctx, SidebarSectionsSlot, section)`. */
export const SidebarSectionsSlot = ListSlot.make<SidebarSection>('layout.sections')

/** A dialog drawn over the window. `component` renders the dialog and decides when it is open, usually from a window event. */
export interface DialogEntry {
  readonly id: string
  readonly order: number
  readonly component: ComponentType
}

/** The window's dialogs, declared by the layout plugin. Add a dialog with `addEntry(ctx, DialogsSlot, dialog)`. */
export const DialogsSlot = ListSlot.make<DialogEntry>('layout.dialogs')

/** An entry in the status bar. `side` picks the left (`start`) or right (`end`) group; `order` sorts within the group, the lowest `order` nearest the group's outer edge. `component` draws the whole entry, including any tooltip or click action. */
export interface StatusBarItem {
  readonly id: string
  readonly order: number
  readonly side: 'start' | 'end'
  readonly component: ComponentType
}

/** The status bar's entries, declared by the layout plugin. Add one with `addEntry(ctx, StatusBarItemsSlot, item)`. */
export const StatusBarItemsSlot = ListSlot.make<StatusBarItem>('layout.statusBar')
