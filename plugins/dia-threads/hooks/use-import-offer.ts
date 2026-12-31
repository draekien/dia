import { toast, useProvided } from '@dia/renderer-plugin'
import {
  PROJECT_REGISTERED_EVENT,
  type ProjectRegistered,
  type WorkspaceActions,
  WorkspaceUiKey,
  workspaceActionsOrAbsent
} from '@dia-plugin/dia-workspace/ui'
import type { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { Effect } from 'effect'
import { useEffect, useRef } from 'react'
import { sessionsText } from '../import-sessions-dialog'

const offer = (
  actions: WorkspaceActions,
  registered: ProjectRegistered,
  onImport: (projectId: ProjectId) => void
) =>
  actions.listImportableSessions(registered.projectId).then(
    (sessions) => {
      if (sessions === null || sessions.length === 0) return
      Effect.runFork(
        Effect.logDebug('Offering to import the sessions of a new project', {
          projectId: registered.projectId,
          count: sessions.length
        })
      )
      toast.add({
        title: `Found ${sessionsText(sessions.length)} for this project`,
        description: registered.directory,
        actionProps: {
          children: 'Import…',
          onClick: () => onImport(registered.projectId)
        }
      })
    },
    (cause: unknown) => {
      Effect.runFork(
        Effect.logWarning('Could not list the sessions of a new project', {
          projectId: registered.projectId,
          cause
        })
      )
    }
  )

/**
 * After the user adds a project, shows a toast offering to import the sessions the agent adapters
 * already hold for its directory, when there are any; its `Import…` action calls `onImport` with
 * the project's id. Mount it once, in a component that stays mounted while the app runs.
 */
export function useImportOffer(onImport: (projectId: ProjectId) => void): void {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const latest = useRef(onImport)

  useEffect(() => {
    latest.current = onImport
  })

  useEffect(() => {
    const listener = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const registered: ProjectRegistered = event.detail
      void offer(actions, registered, (projectId) => latest.current(projectId))
    }
    window.addEventListener(PROJECT_REGISTERED_EVENT, listener)
    return () => window.removeEventListener(PROJECT_REGISTERED_EVENT, listener)
  }, [actions])
}
