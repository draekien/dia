import {
  actions,
  PROJECT_REGISTERED_EVENT,
  type ProjectRegistered,
  toast
} from '@dia/renderer-plugin'
import type { ProjectId } from '@shared/domain/project'
import { Effect } from 'effect'
import { useEffect, useRef } from 'react'

const sessionsText = (count: number): string => (count === 1 ? '1 session' : `${count} sessions`)

const offer = (registered: ProjectRegistered, onImport: (projectId: ProjectId) => void) =>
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
  const latest = useRef(onImport)
  latest.current = onImport

  useEffect(() => {
    const listener = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const registered: ProjectRegistered = event.detail
      void offer(registered, (projectId) => latest.current(projectId))
    }
    window.addEventListener(PROJECT_REGISTERED_EVENT, listener)
    return () => window.removeEventListener(PROJECT_REGISTERED_EVENT, listener)
  }, [])
}
