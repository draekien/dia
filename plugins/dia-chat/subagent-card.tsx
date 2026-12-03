import {
  cn,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle
} from '@dia/renderer-plugin'
import { Bot } from 'lucide-react'
import { type Subagent, type SubagentLine, subagentFacts } from './subagents'
import { ToolCallLabel } from './tool-call-label'

function LineView({ line }: { readonly line: SubagentLine }): React.JSX.Element {
  switch (line.kind) {
    case 'action':
      return (
        <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
          <ToolCallLabel part={line.step} />
        </div>
      )
    case 'thinking':
      return <ItemDescription className="line-clamp-1 text-xs">Thinking</ItemDescription>
    case 'failure':
      return <ItemDescription className="text-xs text-foreground">{line.text}</ItemDescription>
    case 'text':
    case 'result':
      return <ItemDescription className="line-clamp-1 text-xs">{line.text}</ItemDescription>
  }
}

/**
 * A subagent as a card: a `Bot` icon, its description and type, its facts, and one line under them
 * (its latest action while running, else its failure or the first line of its result). Pass
 * `onOpen` to make the card a button that shows the subagent in the Subagents panel; `selected`
 * marks the card the panel shows.
 */
export function SubagentCard({
  subagent,
  selected = false,
  onOpen
}: {
  readonly subagent: Subagent
  readonly selected?: boolean
  readonly onOpen?: (toolCallId: string) => void
}): React.JSX.Element {
  const facts = subagentFacts(subagent)
  return (
    <Item
      variant={selected ? 'muted' : 'outline'}
      size="sm"
      render={
        onOpen === undefined ? undefined : (
          <button type="button" aria-current={selected ? 'true' : undefined} />
        )
      }
      onClick={onOpen === undefined ? undefined : () => onOpen(subagent.toolCallId)}
      className={cn(
        'flex-nowrap items-start',
        onOpen !== undefined && 'w-full cursor-pointer text-left hover:bg-muted/60'
      )}
    >
      <ItemMedia variant="icon">
        <Bot />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="max-w-full">
          <span className="min-w-0 truncate" title={subagent.description}>
            {subagent.description}
          </span>
          {subagent.subagentType !== undefined && (
            <span
              className="max-w-[40%] shrink-0 truncate font-mono text-xs font-normal text-muted-foreground"
              title={subagent.subagentType}
            >
              {subagent.subagentType}
            </span>
          )}
        </ItemTitle>
        {subagent.line !== undefined && <LineView line={subagent.line} />}
      </ItemContent>
      {facts !== '' && (
        <ItemActions className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {facts}
        </ItemActions>
      )}
    </Item>
  )
}
