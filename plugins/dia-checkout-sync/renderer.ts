import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, followHost } from '@dia/renderer-plugin'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { StatusBarItemsSlot } from '@dia-plugin/dia-layout/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { followSettingsUi } from '@dia-plugin/dia-settings/ui'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { FolderSyncIcon, SettingsIcon } from 'lucide-react'
import { createElement } from 'react'
import { CHECKOUT_SYNC_PAGE, FollowCheckoutSync } from './calls'
import { CheckoutSyncSettingsPage } from './settings-page'
import { CheckoutSyncEntry } from './status-entry'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const settings = yield* followSettingsUi(ctx)
    const statusAtom = Atom.make(followHost(ctx, FollowCheckoutSync, {}))
    yield* addEntry(ctx, StatusBarItemsSlot, {
      id: 'checkout-sync',
      order: 30,
      side: 'start',
      component: () => createElement(CheckoutSyncEntry, { statusAtom })
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: CHECKOUT_SYNC_PAGE,
      order: 48,
      label: 'Checkout sync',
      group: 'projects',
      icon: FolderSyncIcon,
      component: () => createElement(CheckoutSyncSettingsPage, { statusAtom })
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'checkout-sync-settings',
      order: 148,
      group: 'Settings pages',
      label: 'Settings › Checkout sync',
      icon: SettingsIcon,
      keywords: ['checkout', 'git', 'pull', 'fetch', 'sync'],
      searchOnly: true,
      run: () => settings.open({ plugin: ctx.name, id: CHECKOUT_SYNC_PAGE })
    })
    yield* Effect.logInfo('Checkout sync status and settings page added', { plugin: ctx.name })
  })

export default setup
