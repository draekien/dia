import { type ListEntryKey, ListSlot, ServiceKey } from '@dia/plugin'
import type { Attention } from '@dia-plugin/dia-agent-adapters/session'
import type * as PaneChat from '@dia-plugin/dia-run-events/chat'
import type { RunAnswer } from '@dia-plugin/dia-runs/runs'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { type Effect, Predicate } from 'effect'
import type { ComponentType } from 'react'

/**
 * A row on the session rail. `category` names the card the row joins: rows whose categories are
 * equal ignoring case share one card, titled as the first of them in list order spells it, and
 * placed by that row's `order`. `name` labels the row's checkbox in Settings › Threads › Session
 * details. `component` draws zero or more `FactLine`s for the visible pane, or renders `null`.
 */
export interface RailRow {
  readonly id: string
  readonly order: number
  readonly category: string
  readonly name: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

/** The session rail's rows, declared by the chat plugin. Add a row with `addEntry(ctx, RailRowsSlot, row)`. */
export const RailRowsSlot = ListSlot.make<RailRow>('chat.railRows')

/** What a rail action asks the user before it acts. `confirmLabel` names the result of accepting. */
export interface RailConfirmation {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly onConfirm: () => void
}

/** Props of a {@link RailAction}'s component. */
export interface RailActionProps {
  readonly paneId: PaneId
  /** Opens a dialog with `Cancel` and `confirmLabel`; `onConfirm` runs only if the user accepts. */
  readonly confirm: (confirmation: RailConfirmation) => void
}

/**
 * Menu items in a session rail card's `⋮` menu. `category` names the card, matched as
 * {@link RailRow.category} is. `component` draws one or more `DropdownMenuItem`s for the visible
 * pane; an item that cannot act is `disabled`, not left out. To ask before acting, an item calls
 * `confirm` from its `onClick`.
 */
export interface RailAction {
  readonly id: string
  readonly order: number
  readonly category: string
  readonly component: ComponentType<RailActionProps>
}

/** The session rail's card actions, declared by the chat plugin. Add one with `addEntry(ctx, RailActionsSlot, action)`. */
export const RailActionsSlot = ListSlot.make<RailAction>('chat.railActions')

/** An item of the status row under a thread's composer, at its right end. */
export interface ComposerStatusEntry {
  readonly id: string
  readonly order: number
  /** Draws the whole item for the thread `paneId`, or null while it has nothing to show. */
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

/** The composer's status items, declared by the chat plugin and shown in `order`. Add one with `addEntry(ctx, ComposerStatusSlot, entry)`. */
export const ComposerStatusSlot = ListSlot.make<ComposerStatusEntry>('chat.composerStatus')

/** A section of the Settings › Threads page, below Session details. `component` draws the whole section. */
export interface ThreadsSettingsSection {
  readonly id: string
  readonly order: number
  readonly component: ComponentType
}

/**
 * The sections other plugins add to the Settings › Threads page, declared by the chat plugin and
 * shown in `order`. Add one with `addEntry(ctx, ThreadsSettingsSectionsSlot, section)`.
 */
export const ThreadsSettingsSectionsSlot = ListSlot.make<ThreadsSettingsSection>(
  'chat.threadsSettingsSections'
)

/**
 * A panel in the right panel region beside the transcript. The region draws the header with
 * `title`; `component` draws the body for the tab's pane.
 */
export interface Panel {
  readonly id: string
  readonly order: number
  readonly title: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}

/**
 * The right panel region's panels, declared by the chat plugin. Every panel applies to every chat
 * tab. Add a panel with `addEntry(ctx, PanelsSlot, panel)`.
 */
export const PanelsSlot = ListSlot.make<Panel>('chat.panels')

/** What the chat plugin lets another plugin do with the right panel region. */
export interface RightPanelControl {
  /** Opens the right panel of the tab showing `paneId` on `panel`, an entry of {@link PanelsSlot}. */
  readonly open: (paneId: PaneId, panel: ListEntryKey) => void
}

/**
 * The key the chat plugin provides its {@link RightPanelControl} under. Read it with
 * `useProvided(RightPanelKey)` in a component, or `ctx.whenProvided([RightPanelKey], ...)`; it is
 * absent while no chat plugin is loaded.
 */
export const RightPanelKey = ServiceKey.make(
  'chat.rightPanel',
  (value): value is RightPanelControl =>
    Predicate.hasProperty(value, 'open') && Predicate.isFunction(value.open)
)

/**
 * The bottom panel region's panels, declared by the chat plugin. The region sits under the
 * transcript and composer, draws the header with `title`, and `component` draws the body for the
 * tab's pane. Every panel applies to every chat tab. Add a panel with
 * `addEntry(ctx, BottomPanelsSlot, panel)`.
 */
export const BottomPanelsSlot = ListSlot.make<Panel>('chat.bottomPanels')

/**
 * Content shown at the end of one turn in the transcript, under the turn's last message.
 * `messageIds` are the ids of the user messages that open the turn's stretch of the transcript,
 * in transcript order: the messages sent to start it, as `PaneUserMessagesSent` carries them.
 * `component` may render nothing, as for a turn still running. A component that throws renders
 * nothing.
 */
export interface TurnFooter {
  readonly id: string
  readonly order: number
  readonly component: ComponentType<{
    readonly paneId: PaneId
    readonly messageIds: ReadonlyArray<string>
  }>
}

/**
 * The transcript's turn footers, declared by the chat plugin. Every footer shows under every
 * turn of every chat tab, ordered by `order`. Add one with `addEntry(ctx, TurnFootersSlot, footer)`.
 */
export const TurnFootersSlot = ListSlot.make<TurnFooter>('chat.turnFooters')

/** Props of the request card: `request` is drawn as the pane draws it; `onAnswer` is called once with the user's answer. */
export interface RequestCardProps {
  readonly request: Attention.UserInputRequest
  readonly onAnswer: (answer: RunAnswer) => void
}

/**
 * The card the chat plugin draws an open permission request, clarifying question or plan review
 * with, outside a pane. Read it with `useProvided(RequestCardKey)`; it is `undefined` while the
 * chat plugin is not loaded.
 */
export const RequestCardKey = ServiceKey.make(
  'chatRequestCard',
  (value): value is ComponentType<RequestCardProps> => typeof value === 'function'
)

/**
 * A place other than a project that a new thread can start in, such as the Assistant. The
 * new-thread page offers it as "with the {label}" in its target picker, with `icon`, and hides the
 * workspace control for it. `send` starts the thread with `text` and shows it; it fails with a
 * reason the page shows above the composer, keeping the draft.
 */
export interface ThreadTargetEntry {
  readonly id: string
  readonly order: number
  readonly label: string
  readonly icon: ComponentType<{ readonly className?: string }>
  readonly send: (text: string) => Effect.Effect<void, string>
}

/**
 * The new-thread page's targets besides the user's projects, declared by the chat plugin. Add one
 * with `addEntry(ctx, ThreadTargetsSlot, target)`; a draft names it by the adding plugin and `id`.
 */
export const ThreadTargetsSlot = ListSlot.make<ThreadTargetEntry>('chat.threadTargets')

/** The {@link ThreadTargetsSlot} entry a draft's `target` names, or undefined when no plugin adds it. */
export const targetEntryOf = <
  E extends { readonly key: { readonly plugin: string; readonly id: string } }
>(
  entries: ReadonlyArray<E>,
  target: { readonly plugin: string; readonly id: string }
): E | undefined =>
  entries.find((entry) => entry.key.plugin === target.plugin && entry.key.id === target.id)

/**
 * A view that draws a matching tool call in a turn in place of the default row, outside steps
 * sections. `matches` is called for every tool call on every render, so keep it cheap;
 * `component` receives only parts for which it returned true.
 */
export interface ToolCallView {
  readonly id: string
  readonly order: number
  readonly matches: (part: PaneChat.ToolCallPart) => boolean
  readonly component: ComponentType<{ readonly part: PaneChat.ToolCallPart }>
}

/**
 * The transcript's tool-call views, declared by the chat plugin. Add one with
 * `addEntry(ctx, ToolCallViewsSlot, view)`; the first view by order that matches a call draws it.
 */
export const ToolCallViewsSlot = ListSlot.make<ToolCallView>('chat.toolCallViews')

/**
 * A view that draws a plugin's transcript item (`PluginItem`) whose `plugin` and `kind` match.
 * `component` receives the item's run and id, and loads the item's content from its plugin.
 */
export interface TranscriptItemView {
  readonly id: string
  readonly order: number
  readonly plugin: string
  readonly kind: string
  readonly component: ComponentType<{ readonly paneId: PaneId; readonly itemId: string }>
}

/**
 * The transcript's plugin item views, declared by the chat plugin. Add one with
 * `addEntry(ctx, TranscriptItemViewsSlot, view)`; the first view by order whose `plugin` and
 * `kind` match an item draws it. An item no view matches draws nothing.
 */
export const TranscriptItemViewsSlot = ListSlot.make<TranscriptItemView>('chat.transcriptItemViews')
