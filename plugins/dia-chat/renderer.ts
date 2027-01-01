import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, atomRegistry, declareList, fillSlot } from '@dia/renderer-plugin'
import { AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import {
  BottomPanelsSlot,
  ComposerStatusSlot,
  PanelsSlot,
  RailActionsSlot,
  RailRowsSlot,
  RequestCardKey,
  RightPanelKey,
  ThreadsSettingsSectionsSlot,
  ThreadTargetsSlot,
  ToolCallViewsSlot,
  TranscriptItemViewsSlot,
  TurnFootersSlot
} from '@dia-plugin/dia-chat/slots'
import { HeaderActionsSlot, ThreadSlot } from '@dia-plugin/dia-layout/slots'
import { GeneralSettingsSlot, SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { Effect, Option, type Scope } from 'effect'
import type { Atom } from 'effect/reactivity'
import { MessagesSquareIcon } from 'lucide-react'
import { BackgroundTasksRow } from './background-tasks'
import { Chat } from './chat'
import { CONTEXT_ROW_ID, ContextRow } from './context-card'
import { DevServersRow } from './dev-servers'
import { HEADER_ACTIONS } from './header-actions'
import { SUBAGENTS_PANEL } from './hooks/use-shown-subagent'
import { agentAdaptersUiAtom, workspaceUiAtom } from './pane-chat-atoms'
import { RequestCard } from './request-card'
import { openRightPanel } from './right-panel-state'
import { SendModeToggle } from './send-mode-toggle'
import { SubagentsPanel } from './subagents-panel'
import { TaskListRow } from './task-list-card'
import { ThreadsSettingsPage } from './threads-settings'
import { TranscriptWidthToggle } from './transcript-width-toggle'

const heldIn = <A>(
  atom: Atom.Writable<Option.Option<A>>,
  service: A
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => atomRegistry.set(atom, Option.some(service))),
    () => Effect.sync(() => atomRegistry.set(atom, Option.none()))
  )

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* ctx.whenProvided([AgentAdaptersUiKey], ({ agentAdaptersUi }) =>
      heldIn(agentAdaptersUiAtom, agentAdaptersUi)
    )
    yield* ctx.whenProvided([WorkspaceUiKey], ({ workspaceUi }) =>
      heldIn(workspaceUiAtom, workspaceUi)
    )
    yield* declareList(ctx, RailRowsSlot)
    yield* declareList(ctx, RailActionsSlot)
    yield* declareList(ctx, ComposerStatusSlot)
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
    yield* ctx.provide(RightPanelKey, { open: openRightPanel })
    yield* Effect.logDebug('Right panel control provided', { key: RightPanelKey.name })
    yield* Effect.forEach(HEADER_ACTIONS, (action) => addEntry(ctx, HeaderActionsSlot, action), {
      discard: true
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: CONTEXT_ROW_ID,
      order: 10,
      category: 'Session',
      name: 'Context',
      component: ContextRow
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'dev-servers',
      order: 20,
      category: 'Dev servers',
      name: 'Dev servers',
      component: DevServersRow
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
    yield* addEntry(ctx, GeneralSettingsSlot, {
      id: 'send-mode',
      order: 20,
      label: 'Send mode',
      component: SendModeToggle
    })
    yield* addEntry(ctx, GeneralSettingsSlot, {
      id: 'transcript-width',
      order: 40,
      label: 'Transcript width',
      component: TranscriptWidthToggle
    })
    yield* addEntry(ctx, PanelsSlot, {
      id: SUBAGENTS_PANEL.id,
      order: 60,
      title: 'Subagents',
      component: SubagentsPanel
    })
  })

export default setup
