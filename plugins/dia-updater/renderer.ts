import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { DialogsSlot, StatusBarItemsSlot, WindowStatusSlot } from '@dia-plugin/dia-layout/slots'
import { Effect } from 'effect'
import { InfoIcon } from 'lucide-react'
import { AboutHost, openAbout } from './about-host'
import { UpdateEntry } from './update-entry'
import { UpdateIndicator } from './update-indicator'
import { VersionEntry } from './version-entry'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* addEntry(ctx, DialogsSlot, { id: 'about', order: 30, component: AboutHost })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'about',
      order: 20,
      group: 'Help',
      label: 'About dia',
      icon: InfoIcon,
      run: openAbout
    })
    yield* addEntry(ctx, StatusBarItemsSlot, {
      id: 'update',
      order: 10,
      side: 'start',
      component: UpdateEntry
    })
    yield* addEntry(ctx, StatusBarItemsSlot, {
      id: 'version',
      order: 20,
      side: 'start',
      component: VersionEntry
    })
    yield* addEntry(ctx, WindowStatusSlot, {
      id: 'update',
      order: 10,
      component: UpdateIndicator
    })
    yield* Effect.logInfo('Updater entries added', { plugin: ctx.name })
  })

export default setup
