import type { SettingsLocation } from '@dia-plugin/dia-settings/ui'

/** The Claude Code panel of the Adapters page; open it with `SettingsUiKey`. */
export const CLAUDE_CODE_SETTINGS = {
  plugin: 'dia-agent-adapters',
  id: 'adapters',
  section: 'dia-claude-code'
} as const satisfies SettingsLocation
