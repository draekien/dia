import type * as PaneChat from '@dia-plugin/dia-run-events/chat'
import type { AgentName, TabNotFoundError } from '@dia-plugin/dia-workspace/workspace'
import type { Effect } from 'effect'
import type { TitleWriter } from './writer'

/** What titling a thread reads and writes; each member is a seam to the Host. */
export interface TitleDeps {
  /** The chat state of a run, as `RunEvents.snapshot` returns it. */
  readonly snapshot: (runId: string) => Effect.Effect<PaneChat.PaneChatSnapshot>
  readonly writer: TitleWriter
  /** Renames a tab, as `WorkspaceService.renameTab` does. */
  readonly rename: (paneId: string, name: AgentName) => Effect.Effect<void, TabNotFoundError>
}
