// @vitest-environment jsdom
import { atomRegistry, TooltipProvider } from '@dia/renderer-plugin'
import { MarkdownKey, type MarkdownProps } from '@dia-plugin/dia-markdown/markdown'
import type { SubagentStep, SubagentToolCallPart } from '@dia-plugin/dia-run-events/chat'
import {
  emptyPaneChatState,
  type PaneChatState,
  type ToolCallPart
} from '@dia-plugin/dia-run-events/chat'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { RegistryContext } from '@effect/atom-react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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
  const { useServiceAtom: readServiceAtom } = original
  return {
    ...original,
    useServiceAtom: (
      key: { readonly name: string },
      select: (ui: unknown) => unknown,
      fallback: never
    ) =>
      key.name === 'workspaceUi'
        ? select({ workspace: chat.workspace })
        : readServiceAtom(key as never, select as never, fallback),
    useProvided: (key: unknown) => (key === MarkdownKey ? ProvidedMarkdown : undefined)
  }
})

const partViewRendered = vi.hoisted(() => vi.fn())

vi.mock('./transcript-parts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./transcript-parts')>()
  const CountedPartView = (props: React.ComponentProps<typeof original.PartView>) => {
    partViewRendered()
    return <original.PartView {...props} />
  }
  return { ...original, PartView: CountedPartView }
})

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

afterAll(() => {
  vi.unstubAllGlobals()
})

afterEach(cleanup)

let nextPane = 0

const toolStep = (index: number): SubagentToolCallPart => ({
  type: 'tool-call',
  toolCallId: `read-${index}`,
  name: 'Read',
  state: 'done',
  input: { file_path: `/repo/file-${index}.ts` }
})

const textStep = (index: number): SubagentStep => ({
  type: 'text',
  content: `step-${String(index).padStart(2, '0')}.`
})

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
    <RegistryContext.Provider value={atomRegistry}>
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

const titleHeading = () => within(panel()).getByRole('heading', { level: 3 })

const sectionHeadings = () =>
  within(panel())
    .getAllByRole('heading', { level: 4 })
    .map((heading) => heading.textContent)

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

  it('says so when the thread has no subagents, and when subagents appear', () => {
    showPanel(emptyPaneChatState)

    expect(within(panel()).getByRole('status').textContent).toBe(
      'No subagents in this threadSubagents appear here when the agent uses the Agent tool.'
    )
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

    expect(sectionHeadings()).toEqual(['Failed', 'Prompt', 'Steps'])
  })

  it('puts the result first, then the prompt and the steps, once a subagent is done', () => {
    showPanel(withSubagents(agentCall('a')))

    openCard(/Subagent a/)

    expect([titleHeading().textContent, sectionHeadings()]).toEqual([
      'Subagent a',
      ['Result', 'Prompt', 'Steps']
    ])
  })

  it('puts the steps before the prompt while a subagent runs', () => {
    showPanel(withSubagents(agentCall('a', { state: 'running', output: undefined })))

    openCard(/Subagent a/)

    expect(sectionHeadings()).toEqual(['Steps', 'Prompt'])
  })

  it('colours a failed subagent’s status and Failed heading as an error', () => {
    showPanel(withSubagents(agentCall('a', { isError: true, output: 'Bash was denied' })))

    openCard(/Subagent a/)

    const status = panel().querySelector('[data-slot="status"]')
    const failed = within(panel()).getByRole('heading', { level: 4, name: 'Failed' })
    expect([
      status?.classList.contains('text-destructive'),
      failed.classList.contains('text-destructive')
    ]).toEqual([true, true])
  })

  it('shows Starting… while a running subagent has no steps', () => {
    showPanel(withSubagents(agentCall('a', { state: 'running', output: undefined })))

    openCard(/Subagent a/)

    expect(panel().textContent).toContain('Starting…')
  })

  it('pads the detail and shows its tool count as a figure', () => {
    showPanel(withSubagents(agentCall('a', { subagentSteps: [toolStep(1), toolStep(2)] })))

    openCard(/Subagent a/)

    const root = titleHeading().closest('.p-3')
    const figure = root?.querySelector('[data-slot="figure"]')
    expect([root === null, figure?.getAttribute('value')]).toEqual([false, '2'])
  })

  describe('the prompt', () => {
    const heights = { scroll: 0, client: 0 }
    beforeAll(() => {
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get: () => heights.scroll
      })
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => heights.client
      })
    })
    afterAll(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    })

    const promptText = () => within(panel()).getByText('Prompt of a')

    it('is limited to six lines with Show full prompt when the limit hides text', () => {
      Object.assign(heights, { scroll: 300, client: 96 })
      showPanel(withSubagents(agentCall('a')))
      openCard(/Subagent a/)

      fireEvent.click(screen.getByRole('button', { name: 'Show full prompt' }))

      expect(promptText().classList.contains('line-clamp-6')).toBe(false)
    })

    it('is limited to six lines again after Show less', () => {
      Object.assign(heights, { scroll: 300, client: 96 })
      showPanel(withSubagents(agentCall('a')))
      openCard(/Subagent a/)
      fireEvent.click(screen.getByRole('button', { name: 'Show full prompt' }))

      fireEvent.click(screen.getByRole('button', { name: 'Show less' }))

      expect(promptText().classList.contains('line-clamp-6')).toBe(true)
    })

    it('has no Show full prompt when the whole prompt fits', () => {
      Object.assign(heights, { scroll: 40, client: 40 })
      showPanel(withSubagents(agentCall('a')))

      openCard(/Subagent a/)

      expect(screen.queryByRole('button', { name: 'Show full prompt' })).toBeNull()
    })
  })

  it('shows the last 8 of 18 steps and a button for the 10 earlier ones', () => {
    const steps = Array.from({ length: 18 }, (_, index) => textStep(index + 1))
    showPanel(withSubagents(agentCall('a', { subagentSteps: steps })))
    openCard(/Subagent a/)

    const before = [
      panel().textContent?.includes('step-10.'),
      panel().textContent?.includes('step-11.')
    ]
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 earlier steps' }))

    expect([before, panel().textContent?.includes('step-01.')]).toEqual([[false, true], true])
  })

  describe('copying', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    beforeAll(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    })
    afterAll(() => {
      Reflect.deleteProperty(navigator, 'clipboard')
    })
    afterEach(() => {
      writeText.mockReset()
      vi.useRealTimers()
    })

    it('copies the result text', async () => {
      writeText.mockResolvedValue(undefined)
      showPanel(withSubagents(agentCall('a')))
      openCard(/Subagent a/)

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy result' }))
      })

      expect(writeText).toHaveBeenCalledWith('Result of a')
    })

    it('shows that it copied, then returns to Copy after 2 seconds', async () => {
      vi.useFakeTimers()
      writeText.mockResolvedValue(undefined)
      showPanel(withSubagents(agentCall('a')))
      openCard(/Subagent a/)
      const button = screen.getByRole('button', { name: 'Copy prompt' })

      await act(async () => {
        fireEvent.click(button)
      })
      const copied = button.querySelector('.lucide-check') !== null
      act(() => vi.advanceTimersByTime(2_000))

      expect([copied, button.querySelector('.lucide-check') !== null]).toEqual([true, false])
    })

    it('does not show that it copied when the clipboard refuses the text', async () => {
      writeText.mockRejectedValue(new Error('Document is not focused'))
      showPanel(withSubagents(agentCall('a')))
      openCard(/Subagent a/)
      const button = screen.getByRole('button', { name: 'Copy prompt' })

      await act(async () => {
        fireEvent.click(button)
      })

      expect(button.querySelector('.lucide-check')).toBeNull()
    })
  })

  describe('focus', () => {
    const rowLink = (name: string) =>
      within(panel()).getByRole('button', { name: new RegExp(`^Subagent ${name}`) })

    it('moves to the title of a subagent opened from the list', () => {
      showPanel(withSubagents(agentCall('a'), agentCall('b')))

      fireEvent.click(rowLink('b'))

      expect(document.activeElement).toBe(titleHeading())
    })

    it('returns to the row of the subagent shown when All subagents is clicked', () => {
      showPanel(withSubagents(agentCall('a'), agentCall('b')))
      fireEvent.click(rowLink('b'))

      fireEvent.click(screen.getByRole('button', { name: 'All subagents' }))

      expect(document.activeElement).toBe(rowLink('b'))
    })

    it('returns to the row of the subagent a card opened after one the list opened', () => {
      showPanel(withSubagents(agentCall('a'), agentCall('b')))
      fireEvent.click(rowLink('a'))
      openCard(/Subagent b/)

      fireEvent.click(screen.getByRole('button', { name: 'All subagents' }))

      expect(document.activeElement).toBe(rowLink('b'))
    })

    it('stays on the card that opened a subagent', () => {
      showPanel(withSubagents(agentCall('a')))
      const card = within(screen.getByRole('region', { name: 'Transcript' })).getByRole('button', {
        name: /Subagent a/
      })
      card.focus()

      fireEvent.click(card)

      expect(document.activeElement).toBe(card)
    })

    it('stays on the card that reopens a subagent the list opened earlier', () => {
      showPanel(withSubagents(agentCall('a'), agentCall('b')))
      fireEvent.click(rowLink('a'))
      openCard(/Subagent b/)
      const card = within(screen.getByRole('region', { name: 'Transcript' })).getByRole('button', {
        name: /Subagent a/
      })
      card.focus()

      fireEvent.click(card)

      expect(document.activeElement).toBe(card)
    })

    it('moves nowhere when the subagent shown is gone from the thread', () => {
      showPanel(withSubagents(agentCall('a')), 'rewound-away')
      const show = screen.getByRole('button', { name: 'Show rewound-away' })
      show.focus()

      fireEvent.click(show)

      expect(document.activeElement).toBe(show)
    })
  })

  describe('the clock', () => {
    const CLOCK_START = 1_700_000_000_000
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    const running = (toolCallId: string) =>
      agentCall(toolCallId, { state: 'running', output: undefined, startedAt: CLOCK_START })

    it('runs one interval for two running subagents and times both', () => {
      vi.useFakeTimers({ now: CLOCK_START })
      const setInterval = vi.spyOn(window, 'setInterval')
      showPanel(withSubagents(running('a'), running('b')))
      const timesAt = () =>
        screen.getAllByRole('listitem').map((row) => row.lastElementChild?.textContent ?? '')
      const before = timesAt()

      act(() => vi.advanceTimersByTime(3_000))

      expect([
        setInterval.mock.calls.filter(([, delay]) => delay === 1_000).length,
        timesAt().every((time, index) => time !== before[index])
      ]).toEqual([1, true])
    })

    it('redraws the time each second without redrawing the steps', () => {
      vi.useFakeTimers({ now: CLOCK_START })
      showPanel(withSubagents({ ...running('a'), subagentSteps: [toolStep(1)] }))
      openCard(/Subagent a/)
      const before = partViewRendered.mock.calls.length

      act(() => vi.advanceTimersByTime(3_000))

      expect(partViewRendered.mock.calls.length).toBe(before)
    })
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
      `dia-media://file/?path=${encodeURIComponent('/repo/out/plot.png')}`
    )
  })
})
