import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { AdapterPanelsSlot } from '@dia-plugin/dia-agent-adapters/slots'
import { CLAUDE_CODE_SETTINGS } from '@dia-plugin/dia-claude-code-settings/location'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { GeneralSettingsSlot } from '@dia-plugin/dia-settings/slots'
import { followSettingsUi } from '@dia-plugin/dia-settings/ui'
import { Effect } from 'effect'
import { SettingsIcon } from 'lucide-react'
import { ClaudeCodeMarketplaces } from './marketplaces-tab'
import { ClaudeCodeModels } from './models-tab'
import { ClaudeCodeHealthLabel, ClaudeCodeOverview } from './overview-tab'
import { ClaudeCodePlugins } from './plugins-tab'
import { UsageLimitResumeToggle } from './usage-limit-resume'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const settings = yield* followSettingsUi(ctx)
    yield* addEntry(ctx, AdapterPanelsSlot, {
      id: 'dia-claude-code',
      order: 10,
      label: 'Claude Code',
      statusLine: ClaudeCodeHealthLabel,
      tabs: [
        { id: 'overview', label: 'Overview', component: ClaudeCodeOverview },
        { id: 'models', label: 'Models', component: ClaudeCodeModels },
        { id: 'plugins', label: 'Plugins', component: ClaudeCodePlugins },
        { id: 'marketplaces', label: 'Marketplaces', component: ClaudeCodeMarketplaces }
      ]
    })
    yield* addEntry(ctx, GeneralSettingsSlot, {
      id: 'usage-limit-resume',
      order: 30,
      label: 'When the usage limit resets',
      component: UsageLimitResumeToggle
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'claude-code',
      order: 125,
      group: 'Settings pages',
      label: 'Settings › Adapters › Claude Code',
      icon: SettingsIcon,
      keywords: ['claude', 'models', 'model', 'health', 'install', 'marketplaces'],
      searchOnly: true,
      run: () => settings.open(CLAUDE_CODE_SETTINGS)
    })
  })

export default setup
