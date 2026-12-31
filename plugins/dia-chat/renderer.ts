import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList, fillSlot, ThreadSlot } from '@dia/renderer-plugin'
import {
  BottomPanelsSlot,
  PanelsSlot,
  RailRowsSlot,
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
import { BackgroundTasksRow } from './background-tasks'
import { Chat } from './chat'
import { CONTEXT_ROW_ID, ContextRow } from './context-card'
import { SUBAGENTS_PANEL } from './hooks/use-shown-subagent'
import { RequestCard } from './request-card'
import { SubagentsPanel } from './subagents-panel'
import { TaskListRow } from './task-list-card'
import { ThreadsSettingsPage } from './threads-settings'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* declareList(ctx, RailRowsSlot)
    yield* declareList(ctx, ThreadsSettingsSectionsSlot)
    yield* declareList(ctx, PanelsSlot)
    yield* declareList(ctx, BottomPanelsSlot)
    yield* declareList(ctx, TurnFootersSlot)
    yield* declareList(ctx, ToolCallViewsSlot)
    yield* declareList(ctx, TranscriptItemViewsSlot)
    yield* declareList(ctx, ThreadTargetsSlot)
    yield* fillSlot(ctx, ThreadSlot, Chat)
    yield* ctx.provide(RequestCardKey, RequestCard)
    yield* Effect.logDebug('Request card provided', { key: RequestCardKey.name })
    yield* addEntry(ctx, RailRowsSlot, {
      id: CONTEXT_ROW_ID,
      order: 10,
      category: 'Session',
      name: 'Context',
      component: ContextRow
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'background',
      order: 30,
      category: 'Session',
      name: 'Background tasks',
      component: BackgroundTasksRow
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'tasks',
      order: 40,
      category: 'Tasks',
      name: 'Task list',
      component: TaskListRow
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'threads',
      order: 17,
      label: 'Threads',
      group: 'agents',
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
