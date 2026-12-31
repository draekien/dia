import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { BottomPanelsSlot } from '@dia-plugin/dia-chat/slots'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { followSettingsUi } from '@dia-plugin/dia-settings/ui'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Effect } from 'effect'
import { SettingsIcon, SquareTerminalIcon } from 'lucide-react'
import { createElement } from 'react'
import { TerminalSettingsPage } from './terminal-settings'
import { makeTerminalFontAtom, makeTerminalsAtoms, TerminalsPanel } from './terminals-panel'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const settings = yield* followSettingsUi(ctx)
    const terminalsAtoms = makeTerminalsAtoms(ctx)
    const fontAtom = makeTerminalFontAtom(ctx)
    yield* addEntry(ctx, BottomPanelsSlot, {
      id: 'terminals',
      order: 10,
      title: 'Terminals',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(TerminalsPanel, { runId: paneId, terminalsAtoms, fontAtom })
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'terminals',
      order: 47,
      label: 'Terminals',
      group: 'app',
      icon: SquareTerminalIcon,
      component: () => createElement(TerminalSettingsPage, { fontAtom })
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'terminals-settings',
      order: 147,
      group: 'Settings pages',
      label: 'Settings › Terminals',
      icon: SettingsIcon,
      keywords: ['terminal', 'font', 'nerd font', 'windows terminal'],
      searchOnly: true,
      run: () => settings.open({ plugin: 'dia-terminals', id: 'terminals' })
    })
    yield* Effect.logInfo('Terminals panel and settings page added', { plugin: ctx.name })
  })

export default setup
