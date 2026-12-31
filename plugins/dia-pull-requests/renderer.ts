import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import {
  PanelsSlot,
  type RailActionProps,
  RailActionsSlot,
  RailRowsSlot
} from '@dia-plugin/dia-chat/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Effect } from 'effect'
import { createElement } from 'react'
import { makePullRequestAtoms } from './atoms'
import { PullRequestPanel } from './pull-request-panel'
import { PullRequestActions, PullRequestsRow } from './pull-requests-card'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const atoms = makePullRequestAtoms(ctx)
    const panel = { plugin: ctx.name, id: 'pull-request' }
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'pull-requests',
      order: 60,
      category: 'Pull requests',
      name: 'Pull requests',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(PullRequestsRow, { runId: paneId, atoms, panel })
    })
    yield* addEntry(ctx, RailActionsSlot, {
      id: 'unlink',
      order: 60,
      category: 'Pull requests',
      component: ({ paneId, confirm }: RailActionProps) =>
        createElement(PullRequestActions, { runId: paneId, atoms, confirm })
    })
    yield* addEntry(ctx, PanelsSlot, {
      id: panel.id,
      order: 50,
      title: 'Pull request',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(PullRequestPanel, { runId: paneId, atoms })
    })
    yield* Effect.logInfo('Pull requests rail row, card actions and panel added', {
      plugin: ctx.name
    })
  })

export default setup
