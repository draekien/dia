import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { ComposerStatusSlot, ThreadsSettingsSectionsSlot } from '@dia-plugin/dia-chat/slots'
import { BreadcrumbsSlot } from '@dia-plugin/dia-layout/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { followSettingsUi } from '@dia-plugin/dia-settings/ui'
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
import { ArchivedThreadWorktreeChip, ThreadWorktreeChip } from './worktree-chip'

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
    yield* addEntry(ctx, BreadcrumbsSlot, {
      id: 'worktree',
      order: 10,
      component: ArchivedThreadWorktreeChip
    })
    yield* addEntry(ctx, ComposerStatusSlot, {
      id: 'worktree',
      order: 10,
      component: ThreadWorktreeChip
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
    yield* toastNewLeftovers(ctx, yield* followSettingsUi(ctx))
  })

export default setup
