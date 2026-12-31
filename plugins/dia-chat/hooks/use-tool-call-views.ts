import { useList } from '@dia/renderer-plugin'
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import type { ComponentType } from 'react'
import { useMemo } from 'react'
import { ToolCallViewsSlot } from '../slots'

/** The view that draws one tool call: the plugin that added it, for its error boundary, and its component. */
export interface ToolCallViewFor {
  readonly plugin: string
  readonly component: ComponentType<{ readonly part: ToolCallPart }>
}

/** How the transcript treats the tool calls that a plugin's view draws. */
export interface ToolCallViews {
  /** Whether a view draws `part`, so it stands outside steps sections: `viewFor(part) !== undefined`. */
  readonly standsAlone: (part: ToolCallPart) => boolean
  /** The first view, by order, that draws `part`; `undefined` when none does. */
  readonly viewFor: (part: ToolCallPart) => ToolCallViewFor | undefined
}

/**
 * The tool-call views plugins have added to `ToolCallViewsSlot`. Call it in every component that
 * lays out or draws a turn's tool calls, so they agree on which calls stand alone. With no view
 * added, no call stands alone.
 */
export function useToolCallViews(): ToolCallViews {
  const views = useList(ToolCallViewsSlot)
  return useMemo(() => {
    const viewFor = (part: ToolCallPart): ToolCallViewFor | undefined => {
      const view = views.find((entry) => entry.matches(part))
      return view === undefined ? undefined : { plugin: view.key.plugin, component: view.component }
    }
    return { viewFor, standsAlone: (part) => viewFor(part) !== undefined }
  }, [views])
}
