import { type AgentName, type PaneId, ServiceKey, type TabNotFoundError } from '@dia/plugin'
import { type Effect, Predicate, Stream } from 'effect'
import type { Workspace } from './workspace'

/** Projects and their tabs, as `dia-workspace` provides them under {@link WorkspaceKey}. */
export interface WorkspaceService {
  /** The workspace now, then each later one. */
  readonly changes: Stream.Stream<Workspace>
  /** Renames the tab of `paneId`. Fails with `TabNotFoundError` when no tab has that id. */
  readonly renameTab: (paneId: PaneId, name: AgentName) => Effect.Effect<void, TabNotFoundError>
  /**
   * Makes `paneId` the visible tab and starts its session when it is not running; does nothing
   * when no tab has that id.
   */
  readonly selectTab: (paneId: PaneId) => Effect.Effect<void>
}

const isWorkspaceService = (value: unknown): value is WorkspaceService =>
  Predicate.hasProperty(value, 'changes') &&
  Stream.isStream(value.changes) &&
  Predicate.hasProperty(value, 'renameTab') &&
  Predicate.isFunction(value.renameTab) &&
  Predicate.hasProperty(value, 'selectTab') &&
  Predicate.isFunction(value.selectTab)

/**
 * The key of the Host's {@link WorkspaceService}, named `workspace`. Read it with
 * `ctx.whenProvided`, and treat a workspace not yet received as unknown, not as empty.
 */
export const WorkspaceKey = ServiceKey.make('workspace', isWorkspaceService)
