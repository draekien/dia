import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList, fillSlot, PluginFailedActionsSlot } from '@dia/renderer-plugin'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { DialogsSlot, WindowStatusSlot } from '@dia-plugin/dia-layout/slots'
import {
  GeneralSettingsSlot,
  PluginPageActionsSlot,
  SettingsPagesSlot
} from '@dia-plugin/dia-settings/slots'
import { Effect } from 'effect'
import { PuzzleIcon, SettingsIcon, SlidersHorizontalIcon } from 'lucide-react'
import { GeneralSettings, ThemeToggle } from './general-settings'
import { OpenPluginsAction } from './open-plugins-action'
import { pluginListAtom } from './plugin-list-atom'
import { PluginLoadIndicator } from './plugin-load-indicator'
import { PluginSettings } from './plugin-settings'
import { SettingsDialog } from './settings-dialog'
import { settingsUi } from './settings-ui'
import { PluginListKey, SettingsUiKey } from './ui'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* ctx.provide(PluginListKey, { plugins: pluginListAtom })
    yield* ctx.provide(SettingsUiKey, settingsUi)
    yield* fillSlot(ctx, PluginFailedActionsSlot, OpenPluginsAction)
    yield* addEntry(ctx, WindowStatusSlot, {
      id: 'plugin-load',
      order: 0,
      component: PluginLoadIndicator
    })
    yield* declareList(ctx, SettingsPagesSlot)
    yield* declareList(ctx, PluginPageActionsSlot)
    yield* declareList(ctx, GeneralSettingsSlot)
    yield* addEntry(ctx, GeneralSettingsSlot, {
      id: 'theme',
      order: 10,
      label: 'Theme',
      component: ThemeToggle
    })
    yield* addEntry(ctx, DialogsSlot, { id: 'settings', order: 10, component: SettingsDialog })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'general',
      order: 10,
      label: 'General',
      group: 'app',
      icon: SlidersHorizontalIcon,
      component: GeneralSettings
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'plugins',
      order: 30,
      label: 'Plugins',
      group: 'plugins',
      icon: PuzzleIcon,
      component: PluginSettings
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'settings',
      order: 10,
      group: 'Settings',
      label: 'Settings',
      icon: SettingsIcon,
      run: () => settingsUi.open()
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'general',
      order: 110,
      group: 'Settings pages',
      label: 'Settings › General',
      icon: SettingsIcon,
      keywords: ['theme', 'dark', 'light', 'send mode', 'queue', 'steer', 'transcript width'],
      searchOnly: true,
      run: () => settingsUi.open({ plugin: 'dia-settings', id: 'general' })
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'plugins',
      order: 130,
      group: 'Settings pages',
      label: 'Settings › Plugins',
      icon: SettingsIcon,
      keywords: ['plugin', 'extensions'],
      searchOnly: true,
      run: () => settingsUi.open({ plugin: 'dia-settings', id: 'plugins' })
    })
    yield* Effect.logInfo('Settings entries added', { plugin: ctx.name })
  })

export default setup
