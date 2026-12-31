import type { PluginServices, PluginSetup } from '@dia/plugin'
import { actions, declareList, fillSlot, RootSlot } from '@dia/renderer-plugin'
import {
  BreadcrumbsSlot,
  DialogsSlot,
  HeaderActionsSlot,
  PagesSlot,
  SidebarSectionsSlot,
  StatusBarItemsSlot,
  WindowStatusSlot
} from '@dia-plugin/dia-layout/slots'
import { Effect } from 'effect'
import { Layout } from './layout'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* declareList(ctx, PagesSlot, {
      onRemove: (page) => Effect.sync(() => actions.closePage(page.key))
    })
    yield* declareList(ctx, DialogsSlot)
    yield* declareList(ctx, BreadcrumbsSlot)
    yield* declareList(ctx, HeaderActionsSlot)
    yield* declareList(ctx, SidebarSectionsSlot)
    yield* declareList(ctx, StatusBarItemsSlot)
    yield* declareList(ctx, WindowStatusSlot)
    yield* fillSlot(ctx, RootSlot, Layout)
  })

export default setup
