// @vitest-environment jsdom
import {
  emptyPaneChatState,
  type PaneChatState,
  type ToolCallPart,
  TooltipProvider
} from '@dia/renderer-plugin'
import { MarkdownKey, type MarkdownProps } from '@dia-plugin/dia-markdown/markdown'
import { RegistryContext } from '@effect/atom-react'
import { AgentName, ProjectId, type Workspace } from '@shared/domain/project'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appRegistry } from '../../src/renderer/src/lib/workspace-atoms'
import { useShownSubagent } from './hooks/use-shown-subagent'
import { SubagentCard } from './subagent-card'
import { subagentOf } from './subagents'
import { SubagentsPanel } from './subagents-panel'

const chat = vi.hoisted(() => ({
  state: undefined as PaneChatState | undefined,
  workspace: undefined as Workspace | undefined
}))

vi.mock('./use-pane-chat', () => ({
  usePaneChat: () => chat.state
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  const { Markdown } = await import('../dia-markdown/markdown-view')
  const ProvidedMarkdown = (props: MarkdownProps) => <Markdown {...props} />
  return {
    ...original,
    useWorkspace: () => chat.workspace,
    useProvided: (key: unknown) => (key === MarkdownKey ? ProvidedMarkdown : undefined)
  }
})

afterEach(cleanup)

let nextPane = 0

const agentCall = (toolCallId: string, fields: Partial<ToolCallPart> = {}): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  name: 'Agent',
  state: 'done',
  input: { description: `Subagent ${toolCallId}`, prompt: `Prompt of ${toolCallId}` },
  output: `Result of ${toolCallId}`,
  ...fields
})

const withSubagents = (...parts: ReadonlyArray<ToolCallPart>): PaneChatState => ({
  ...emptyPaneChatState,
  messages: [{ id: 'turn-1', role: 'assistant', parts }]
})

function OpeningCard({
  paneId,
  part
}: {
  readonly paneId: string
  readonly part: ToolCallPart
}): React.ReactNode {
  const { show } = useShownSubagent(paneId)
  const subagent = subagentOf(part, undefined)
  return subagent === undefined ? null : <SubagentCard subagent={subagent} onOpen={show} />
}

function ShowById({
  paneId,
  toolCallId
}: {
  readonly paneId: string
  readonly toolCallId: string
}) {
  const { show } = useShownSubagent(paneId)
  return (
    <button type="button" onClick={() => show(toolCallId)}>
      Show {toolCallId}
    </button>
  )
}

const workspaceWith = (paneId: string, cwd: string): Workspace => ({
  projects: [
    {
      project: {
        projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'repo',
        isGitRepo: true
      },
      tabs: [
        {
          name: AgentName.make('old-heron'),
          config: {
            paneId,
            cwd,
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: false
        }
      ]
    }
  ],
  visibleTab: paneId
})

const showPanel = (state: PaneChatState, showById?: string, cwd?: string) => {
  chat.state = state
  const paneId = `pane-${nextPane++}`
  chat.workspace = cwd === undefined ? undefined : workspaceWith(paneId, cwd)
  const parts = state.messages.flatMap((message) => message.parts)
  render(
    <RegistryContext.Provider value={appRegistry}>
      <TooltipProvider>
        <section aria-label="Transcript">
          {parts.map((part) =>
            part.type === 'tool-call' ? (
              <OpeningCard key={part.toolCallId} paneId={paneId} part={part} />
            ) : null
          )}
        </section>
        {showById !== undefined && <ShowById paneId={paneId} toolCallId={showById} />}
        <section aria-label="Subagents panel">
          <SubagentsPanel paneId={paneId} />
        </section>
      </TooltipProvider>
    </RegistryContext.Provider>
  )
}

const panel = () => screen.getByRole('region', { name: 'Subagents panel' })

const openCard = (name: RegExp) =>
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Transcript' })).getByRole('button', { name })
  )

describe('SubagentsPanel', () => {
  it('lists the thread’s subagents when none is chosen', () => {
    showPanel(withSubagents(agentCall('a'), agentCall('b')))

    expect(panel().textContent).toContain('2 subagents in this thread')
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Subagent a'),
      expect.stringContaining('Subagent b')
    ])
  })

  it('says so when the thread has no subagents', () => {
    showPanel(emptyPaneChatState)

    expect(panel().textContent).toBe('No subagents in this thread')
  })

  it('shows the subagent whose card was clicked, with its prompt and result', () => {
    showPanel(withSubagents(agentCall('a'), agentCall('b')))

    openCard(/Subagent b/)

    expect(panel().textContent).toContain('Prompt of b')
    expect(panel().textContent).toContain('Result')
    expect(panel().textContent).toContain('Result of b')
    expect(panel().textContent).not.toContain('Prompt of a')
  })

  it('shows a subagent picked from the list', () => {
    showPanel(withSubagents(agentCall('a'), agentCall('b')))

    const rows = screen.getAllByRole('listitem')
    const row = rows[0]?.querySelector('button')
    if (row == null) throw new Error('expected a row button')
    fireEvent.click(row)

    expect(panel().textContent).toContain('Prompt of a')
  })

  it('captions a failed subagent’s error text Failed, not Result', () => {
    showPanel(withSubagents(agentCall('a', { isError: true, output: 'Bash was denied' })))

    openCard(/Subagent a/)

    const headings = Array.from(panel().querySelectorAll('h3')).map((h) => h.textContent)
    expect(headings).toEqual(['Prompt', 'Steps', 'Failed'])
  })

  it('returns to the list from All subagents', () => {
    showPanel(withSubagents(agentCall('a')))
    openCard(/Subagent a/)

    fireEvent.click(screen.getByRole('button', { name: 'All subagents' }))

    expect(panel().textContent).toContain('1 subagent in this thread')
  })

  it('shows the list when the chosen subagent is gone from the thread, as after a rewind', () => {
    showPanel(withSubagents(agentCall('a')), 'rewound-away')

    fireEvent.click(screen.getByRole('button', { name: 'Show rewound-away' }))

    expect(panel().textContent).toContain('1 subagent in this thread')
  })

  it('leaves a row unpeeked when Space is pressed on it', () => {
    showPanel(withSubagents(agentCall('a')))
    const row = screen.getAllByRole('listitem')[0]
    const link = row?.querySelector('button')
    if (row == null || link == null) throw new Error('expected a row')

    fireEvent.keyDown(link, { key: ' ' })

    expect(row.hasAttribute('data-peeked')).toBe(false)
  })

  it('draws a relative image path in a subagent’s result from the pane directory', () => {
    showPanel(
      withSubagents(agentCall('a', { output: '![plot](out/plot.png)' })),
      undefined,
      '/repo'
    )

    openCard(/Subagent a/)

    expect(within(panel()).getByRole('img', { name: 'plot' }).getAttribute('src')).toBe(
      `dia-image://file/?path=${encodeURIComponent('/repo/out/plot.png')}`
    )
  })
})
