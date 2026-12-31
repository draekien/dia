import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList, fillSlot } from '@dia/renderer-plugin'
import { CommandsSlot } from '@dia-plugin/dia-command-palette/slots'
import { SidebarSlot } from '@dia-plugin/dia-layout/slots'
import { SettingsPagesSlot } from '@dia-plugin/dia-settings/slots'
import { followSettingsUi } from '@dia-plugin/dia-settings/ui'
import { followWorkspaceActions } from '@dia-plugin/dia-workspace/ui'
import { Effect } from 'effect'
import { ArchiveIcon, FolderIcon, SettingsIcon, SquarePenIcon } from 'lucide-react'
import { archiveChecks } from './archive-failures'
import { ArchivedThreadsSettings } from './archived-threads-settings'
import { bindRetirementActions } from './background-retirement'
import { ProjectsSettings } from './projects-settings'
import {
  ArchiveChecksKey,
  MetaThreadSourcesSlot,
  ProjectSettingsSlot,
  ThreadRowMenuSlot
} from './slots'
import { ThreadsSidebar } from './threads-sidebar'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const settings = yield* followSettingsUi(ctx)
    const workspaceActions = yield* followWorkspaceActions(ctx)
    bindRetirementActions(workspaceActions)
    yield* declareList(ctx, ThreadRowMenuSlot)
    yield* declareList(ctx, MetaThreadSourcesSlot)
    yield* declareList(ctx, ProjectSettingsSlot)
    yield* ctx.provide(ArchiveChecksKey, archiveChecks)
    yield* fillSlot(ctx, SidebarSlot, ThreadsSidebar)
    yield* addEntry(ctx, CommandsSlot, {
      id: 'new-thread',
      order: 5,
      group: 'Threads',
      label: 'New thread',
      icon: SquarePenIcon,
      keywords: ['draft', 'start', 'compose'],
      run: () => workspaceActions().newThread()
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'projects',
      order: 15,
      label: 'Projects',
      group: 'projects',
      icon: FolderIcon,
      component: ProjectsSettings
    })
    yield* addEntry(ctx, SettingsPagesSlot, {
      id: 'archived-threads',
      order: 18,
      label: 'Archived threads',
      group: 'agents',
      icon: ArchiveIcon,
      component: ArchivedThreadsSettings
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'settings-projects',
      order: 115,
      group: 'Settings pages',
      label: 'Settings › Projects',
      icon: SettingsIcon,
      keywords: ['projects', 'directory', 'remove', 'add'],
      searchOnly: true,
      run: () => settings.open({ plugin: 'dia-threads', id: 'projects' })
    })
    yield* addEntry(ctx, CommandsSlot, {
      id: 'settings-archived-threads',
      order: 116,
      group: 'Settings pages',
      label: 'Settings › Archived threads',
      icon: SettingsIcon,
      keywords: ['archived', 'threads', 'unarchive', 'restore'],
      searchOnly: true,
      run: () => settings.open({ plugin: 'dia-threads', id: 'archived-threads' })
    })
  })

export default setup
