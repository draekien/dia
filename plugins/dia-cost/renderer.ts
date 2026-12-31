import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, callHost } from '@dia/renderer-plugin'
import { RefreshPlanUsage } from '@dia-plugin/dia-agent-adapters/calls'
import { RailRowsSlot, TurnFootersSlot } from '@dia-plugin/dia-chat/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Effect } from 'effect'
import { createElement } from 'react'
import { makePlanUsageAtoms, PlanLimitsRow } from './plan-limits-card'
import { TurnUsageLine } from './turn-usage-line'
import { makeUsageAtoms, TokensRow } from './usage-card'

const refreshPlanUsage = (adapter: string): void => {
  Effect.runFork(
    callHost('dia-agent-adapters', RefreshPlanUsage, { adapter }).pipe(
      Effect.catch((failure) =>
        Effect.logWarning('Could not refresh the plan limits', { adapter, failure: failure._tag })
      )
    )
  )
}

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const usageAtoms = makeUsageAtoms(ctx)
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'tokens',
      order: 20,
      category: 'Session',
      name: 'Tokens',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(TokensRow, { runId: paneId, usageAtoms })
    })
    const planUsageAtoms = makePlanUsageAtoms()
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'plan-limits',
      order: 50,
      category: 'Plan limits',
      name: 'Plan limits',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(PlanLimitsRow, { paneId, planUsageAtoms, refresh: refreshPlanUsage })
    })
    yield* addEntry(ctx, TurnFootersSlot, {
      id: 'turn-usage',
      order: 10,
      component: ({ paneId, messageIds }) =>
        createElement(TurnUsageLine, { runId: paneId, messageIds, usageAtoms })
    })
    yield* Effect.logInfo('Tokens and plan limits rail rows and turn usage line added', {
      plugin: ctx.name
    })
  })

export default setup
