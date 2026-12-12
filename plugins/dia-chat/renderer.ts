import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList, fillSlot, MAIN_TAB } from '@dia/renderer-plugin'
import {
  BottomPanelsSlot,
  PanelsSlot,
  RailCardsSlot,
  RequestCardKey,
  ThreadsSettingsSectionsSlot,
  ThreadTargetsSlot,
  ToolCallViewsSlot,
  TranscriptItemViewsSlot,
  TurnFootersSlot
} from '@dia-plugin/dia-chat/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { Effect } from 'effect'
import { MessagesSquareIcon } from 'lucide-react'
import { BackgroundTasksCard } from './background-tasks'
import { Chat } from './chat'
import { CONTEXT_CARD_ID, ContextCard } from './context-card'
import { SUBAGENTS_PANEL } from './hooks/use-shown-subagent'
import { RequestCard } from './request-card'
import { SubagentsPanel } from './subagents-panel'
import { TaskListCard } from './task-list-card'
import { ThreadsSettingsPage } from './threads-settings'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* declareList(ctx, RailCardsSlot)
    yield* declareList(ctx, ThreadsSettingsSectionsSlot)
    yield* declareList(ctx, PanelsSlot)
    yield* declareList(ctx, BottomPanelsSlot)
    yield* declareList(ctx, TurnFootersSlot)
    yield* declareList(ctx, ToolCallViewsSlot)
    yield* declareList(ctx, TranscriptItemViewsSlot)
    yield* declareList(ctx, ThreadTargetsSlot)
    yield* fillSlot(ctx, MAIN_TAB, Chat)
    yield* ctx.provide(RequestCardKey, RequestCard)
    yield* Effect.logDebug('Request card provided', { key: RequestCardKey.name })
    yield* addEntry(ctx, RailCardsSlot, {
      id: CONTEXT_CARD_ID,
      order: 10,
      title: 'Context',
      component: ContextCard
    })
    yield* addEntry(ctx, RailCardsSlot, {
      id: 'background-tasks',
      order: 20,
      title: 'Background tasks',
      component: BackgroundTasksCard
    })
    yield* addEntry(ctx, RailCardsSlot, {
      id: 'task-list',
      order: 30,
      title: 'Task list',
      component: TaskListCard
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'threads',
      order: 17,
      label: 'Threads',
      icon: MessagesSquareIcon,
      component: ThreadsSettingsPage
    })
    yield* addEntry(ctx, PanelsSlot, {
      id: SUBAGENTS_PANEL.id,
      order: 60,
      title: 'Subagents',
      component: SubagentsPanel
    })
  })

export default setup
