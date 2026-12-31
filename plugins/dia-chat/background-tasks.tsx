import { FactLine } from '@dia/renderer-plugin'
import type { BackgroundTask } from '@dia-plugin/dia-agent-adapters/session'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { usePaneChat } from './use-pane-chat'

/**
 * The agent's background `tasks` (background shells, subagents) as session rail facts: one
 * `Running` line per task with its description, in the order given. Renders nothing when the list
 * is empty.
 */
export function BackgroundTaskList({
  tasks
}: {
  tasks: ReadonlyArray<BackgroundTask>
}): React.JSX.Element | null {
  if (tasks.length === 0) return null
  return (
    <>
      {tasks.map((task) => (
        <FactLine key={task.taskId} label="Running" title={task.description}>
          {task.description}
        </FactLine>
      ))}
    </>
  )
}

/** The session rail's Background tasks row for `paneId`. Add it to `RailRowsSlot` with `addEntry`. */
export function BackgroundTasksRow({
  paneId
}: {
  readonly paneId: PaneId
}): React.JSX.Element | null {
  return <BackgroundTaskList tasks={usePaneChat(paneId).backgroundTasks} />
}
