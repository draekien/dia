import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { ProjectSettingsSlot } from '@dia-plugin/dia-threads/slots'
import { Effect } from 'effect'
import { GitBranchIcon } from 'lucide-react'
import { createElement, Fragment } from 'react'
import {
  makeWorkspaceSettingsAtom,
  ProjectWorkspaceSection,
  WorkspaceDefaultsSection
} from './new-thread-settings'
import { makeWorktreesAtom, WorktreesSettings } from './settings-page'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const worktreesAtom = makeWorktreesAtom(ctx)
    const settingsAtom = makeWorkspaceSettingsAtom(ctx)
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'worktrees',
      order: 46,
      label: 'Worktrees',
      icon: GitBranchIcon,
      component: () =>
        createElement(
          Fragment,
          null,
          createElement(
            'div',
            { className: 'mx-auto w-full max-w-2xl px-4 pt-6' },
            createElement(WorkspaceDefaultsSection, { settingsAtom })
          ),
          createElement(WorktreesSettings, { ctx, worktreesAtom })
        )
    })
    yield* addEntry(ctx, ProjectSettingsSlot, {
      id: 'new-threads',
      order: 10,
      component: ({ project }) => createElement(ProjectWorkspaceSection, { project, settingsAtom })
    })
  })

export default setup
