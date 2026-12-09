import type { PaneId, PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, callHost } from '@dia/renderer-plugin'
import { RefreshPlanUsage } from '@dia-plugin/dia-agent-adapters/calls'
import { RailCardsSlot, TurnFootersSlot } from '@dia-plugin/dia-chat/slots'
import { Effect } from 'effect'
import { createElement } from 'react'
import { makePlanUsageAtoms, PlanLimitsCard } from './plan-limits-card'
import { TurnUsageLine } from './turn-usage-line'
import { makeUsageAtoms, UsageCard } from './usage-card'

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
    yield* addEntry(ctx, RailCardsSlot, {
      id: 'usage',
      order: 50,
      title: 'Usage',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(UsageCard, { runId: paneId, usageAtoms })
    })
    const planUsageAtoms = makePlanUsageAtoms()
    yield* addEntry(ctx, RailCardsSlot, {
      id: 'plan-limits',
      order: 60,
      title: 'Plan limits',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(PlanLimitsCard, { paneId, planUsageAtoms, refresh: refreshPlanUsage })
    })
    yield* addEntry(ctx, TurnFootersSlot, {
      id: 'turn-usage',
      order: 10,
      component: ({ paneId, messageIds }) =>
        createElement(TurnUsageLine, { runId: paneId, messageIds, usageAtoms })
    })
    yield* Effect.logInfo('Usage and plan limits cards and turn usage line added', {
      plugin: ctx.name
    })
  })

export default setup
