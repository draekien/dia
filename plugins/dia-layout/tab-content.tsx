import {
  PluginFailed,
  Slot,
  StartupStream,
  usePluginHealth,
  useServiceAtom
} from '@dia/renderer-plugin'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { usePrevious } from './hooks/use-previous'
import { ThreadSlot } from './slots'

function NoChatPlugin() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-start gap-3">
        <h1 className="text-base font-semibold text-foreground">No chat plugin is loaded</h1>
        <p className="text-sm text-muted-foreground">
          Threads keep running. Their conversations, and new threads, show here once a chat plugin
          loads.
        </p>
      </div>
    </div>
  )
}

function WorkspacePending() {
  const health = usePluginHealth('dia-workspace')
  if (health.state !== 'failed') return <StartupStream />
  return <PluginFailed plugin="dia-workspace" error={health.message} onRetry={health.retry} />
}

/**
 * The layout plugin's own content for `MainSlot`, by the current view: `ThreadSlot` for the visible
 * thread and for the new-thread page (or a notice that no chat plugin is loaded), nothing for a
 * plugin's page, which the layout draws. Until the workspace loads it draws the startup stream, or,
 * when `dia-workspace` failed, its failure with Try again.
 */
export function TabContent() {
  const view = useServiceAtom(WorkspaceUiKey, (ui) => ui.view, undefined)
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  const previousView = usePrevious(view)
  if (view === undefined || workspace === undefined) return <WorkspacePending />
  if (view._tag === 'PageView') return null
  const openedFromNewThread = view._tag === 'TabView' && previousView?._tag === 'NewThreadView'
  return (
    <Slot
      key={view._tag}
      of={ThreadSlot}
      props={{ openedFromNewThread }}
      empty={<NoChatPlugin />}
    />
  )
}
