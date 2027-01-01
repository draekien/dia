import { FactLine } from '@dia/renderer-plugin'
import type { BackgroundTask } from '@dia-plugin/dia-agent-adapters/session'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Array as Arr } from 'effect'
import { usePaneChat } from './use-pane-chat'

const oneUrlPerOrigin = (tasks: ReadonlyArray<BackgroundTask>): ReadonlyArray<URL> =>
  Arr.dedupeWith(
    tasks.flatMap((task) => task.urls ?? []).map((url) => new URL(url)),
    (a, b) => a.origin === b.origin
  )

/**
 * The local servers the agent's background `tasks` have printed, as session rail facts: one
 * `Server` line per origin holding a link that opens in the default browser. Renders nothing while
 * no task has a URL.
 */
export function DevServerList({
  tasks
}: {
  tasks: ReadonlyArray<BackgroundTask>
}): React.JSX.Element | null {
  const urls = oneUrlPerOrigin(tasks)
  if (urls.length === 0) return null
  return (
    <>
      {urls.map((url) => (
        <FactLine key={url.origin} label="Server" title={url.href}>
          <a
            href={url.href}
            target="_blank"
            rel="noreferrer"
            className="truncate rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {url.host}
          </a>
        </FactLine>
      ))}
    </>
  )
}

/** The session rail's Dev servers row for `paneId`. Add it to `RailRowsSlot` with `addEntry`. */
export function DevServersRow({ paneId }: { readonly paneId: PaneId }): React.JSX.Element | null {
  return <DevServerList tasks={usePaneChat(paneId).backgroundTasks} />
}
