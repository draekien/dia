import { useServiceAtom } from '@dia/renderer-plugin'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { tabOf } from '@dia-plugin/dia-workspace/workspace'
import { Result } from 'effect'
import { ArchivedTranscript } from './archived-transcript'
import { useRailCategoriesReport } from './hooks/use-rail-categories-report'
import { NewThreadPage } from './new-thread-page'
import Pane from './pane'

/**
 * The chat for the visible tab, filling `ThreadSlot`; an archived tab shows its transcript
 * read-only, and the new-thread view shows the new-thread page for its draft. Renders nothing for
 * any other view, or when the tab is gone. The composer takes focus when `openedFromNewThread`.
 * While mounted it reports the session rail's categories to the dia-chat host entry.
 */
export function Chat({ openedFromNewThread }: { readonly openedFromNewThread: boolean }) {
  useRailCategoriesReport()
  const view = useServiceAtom(WorkspaceUiKey, (ui) => ui.view, undefined)
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  if (view?._tag === 'NewThreadView')
    return <NewThreadPage key={view.draftId} draftId={view.draftId} />
  if (view?._tag !== 'TabView' || workspace === undefined) return null
  const found = tabOf(workspace, view.paneId)
  if (Result.isFailure(found)) return null
  const { config, archived } = found.success.tab
  const { project } = found.success
  if (archived)
    return <ArchivedTranscript key={config.paneId} paneId={config.paneId} cwd={config.cwd} />
  return (
    <Pane
      key={config.paneId}
      paneId={config.paneId}
      cwd={config.cwd}
      model={config.model}
      backend={config.backend}
      thinkingLevel={config.thinkingLevel}
      permissionMode={config.permissionMode}
      focusComposer={openedFromNewThread}
      projectName={project.displayName}
    />
  )
}
