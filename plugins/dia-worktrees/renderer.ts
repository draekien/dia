import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { ThreadsSettingsSectionsSlot } from '@dia-plugin/dia-chat/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { ArchiveChecksKey, ProjectSettingsSlot } from '@dia-plugin/dia-threads/slots'
import { Effect } from 'effect'
import { GitBranchIcon } from 'lucide-react'
import { createElement } from 'react'
import { makeArchiveCheck } from './archive-check'
import { toastNewLeftovers } from './leftover-toasts'
import {
  makeWorkspaceSettingsAtom,
  ProjectWorkspaceSection,
  WorkspaceDefaultsSection
} from './new-thread-settings'
import { makeWorktreesAtom, makeWorktreesFolderAtom, WorktreesSettings } from './settings-page'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const worktreesAtom = makeWorktreesAtom(ctx)
    const folderAtom = makeWorktreesFolderAtom(ctx)
    const settingsAtom = makeWorkspaceSettingsAtom(ctx)
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'worktrees',
      order: 46,
      label: 'Worktrees',
      group: 'projects',
      icon: GitBranchIcon,
      component: () => createElement(WorktreesSettings, { ctx, worktreesAtom, folderAtom })
    })
    yield* addEntry(ctx, ThreadsSettingsSectionsSlot, {
      id: 'new-threads',
      order: 10,
      component: () => createElement(WorkspaceDefaultsSection, { settingsAtom })
    })
    yield* addEntry(ctx, ProjectSettingsSlot, {
      id: 'new-threads',
      order: 10,
      component: ({ project }) => createElement(ProjectWorkspaceSection, { project, settingsAtom })
    })
    yield* ctx.whenProvided([ArchiveChecksKey], (services) =>
      services[ArchiveChecksKey.name].add(makeArchiveCheck(ctx))
    )
    yield* toastNewLeftovers(ctx)
  })

export default setup
