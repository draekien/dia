import { cn, FactLine } from '@dia/renderer-plugin'
import type { PaneMessage } from '@dia-plugin/dia-run-events/chat'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Option, Schema } from 'effect'
import { useMemo } from 'react'
import { usePaneChat } from './use-pane-chat'

/** One item of the agent's `TodoWrite` task list. */
export const TodoItem = Schema.Struct({
  content: Schema.String,
  status: Schema.Literals(['pending', 'in_progress', 'completed'])
})
export type TodoItem = typeof TodoItem.Type

const decodeTodo = Schema.decodeUnknownOption(TodoItem)

/**
 * The task list of the last `TodoWrite` call in `messages`, in the agent's order, keeping only the
 * items that have a `content` string and a known `status`. Empty when the agent never wrote one.
 */
export const latestTodos = (messages: ReadonlyArray<PaneMessage>): ReadonlyArray<TodoItem> => {
  for (const message of [...messages].reverse()) {
    for (const part of [...message.parts].reverse()) {
      if (part.type !== 'tool-call' || part.name !== 'TodoWrite' || part.input === undefined)
        continue
      const todos = part.input?.todos
      if (!Array.isArray(todos)) return []
      return todos.flatMap((todo: unknown) => Option.toArray(decodeTodo(todo)))
    }
  }
  return []
}

const labels = {
  pending: 'Next',
  in_progress: 'Now',
  completed: 'Done'
} as const

/**
 * The agent's task list `todos` as session rail facts: one line per item, labelled `Done`, `Now`
 * or `Next` by its status, with the item in foreground text while in progress, struck through once
 * completed, and muted otherwise. Renders nothing when the list is empty.
 */
export function TaskList({ todos }: { todos: ReadonlyArray<TodoItem> }): React.JSX.Element | null {
  if (todos.length === 0) return null
  return (
    <>
      {todos.map((todo, index) => (
        <FactLine
          // biome-ignore lint/suspicious/noArrayIndexKey: TodoWrite items carry no id, and two items may share their text
          key={index}
          label={labels[todo.status]}
          title={todo.content}
        >
          <span
            className={cn(
              'truncate',
              todo.status !== 'in_progress' && 'text-muted-foreground',
              todo.status === 'completed' && 'line-through'
            )}
          >
            {todo.content}
          </span>
        </FactLine>
      ))}
    </>
  )
}

/** The session rail's Task list row for `paneId`. Add it to `RailRowsSlot` with `addEntry`. */
export function TaskListRow({ paneId }: { readonly paneId: PaneId }): React.JSX.Element | null {
  const chat = usePaneChat(paneId)
  const todos = useMemo(() => latestTodos(chat.messages), [chat.messages])
  return <TaskList todos={todos} />
}
