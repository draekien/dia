// @vitest-environment jsdom
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { previewDocument } from './document'
import { isShownPreview, PreviewCard } from './preview-card'

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('dark')
})

const TABLE = '<table><tr><td>42</td></tr></table>'

const call = (fields: Partial<ToolCallPart> = {}): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 'p1',
  name: 'mcp__dia__html_preview',
  state: 'done',
  input: { title: 'Totals', html: TABLE },
  ...fields
})

describe('isShownPreview', () => {
  it('is true for a returned html_preview call with valid input', () => {
    expect(isShownPreview(call())).toBe(true)
  })

  it('is false while the call is still running, even with its whole input', () => {
    expect(isShownPreview(call({ state: 'running' }))).toBe(false)
  })

  it('is false for a failed or denied call', () => {
    expect(isShownPreview(call({ isError: true }))).toBe(false)
  })

  it('is false for another tool with the same input', () => {
    expect(isShownPreview(call({ name: 'mcp__dia__link_pull_request' }))).toBe(false)
  })

  it('is false when the input is missing', () => {
    expect(isShownPreview(call({ input: undefined }))).toBe(false)
  })

  it('is false when the input does not decode', () => {
    expect(isShownPreview(call({ input: { title: '', html: TABLE } }))).toBe(false)
  })
})

const inlineFrame = (): HTMLIFrameElement => {
  const frame = document.querySelector('iframe')
  if (frame === null) throw new Error('expected the inline preview iframe')
  return frame
}

const reportHeight = (source: Window | null, height: number) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { diaPreviewHeight: height }, source })
    )
  })

describe('PreviewCard', () => {
  it('shows the title and runs the preview document in a scripts-only sandbox', () => {
    render(<PreviewCard part={call()} />)

    const frame = inlineFrame()
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.getAttribute('srcdoc')).toBe(previewDocument(TABLE, 'light'))
    expect(screen.getByText('Totals').tagName).toBe('SPAN')
  })

  it('fixes the document to the dark theme while dia shows the dark theme', () => {
    document.documentElement.classList.add('dark')

    render(<PreviewCard part={call()} />)

    expect(inlineFrame().getAttribute('srcdoc')).toBe(previewDocument(TABLE, 'dark'))
  })

  it('rebuilds the document in the light theme when dia leaves the dark theme', async () => {
    document.documentElement.classList.add('dark')
    render(<PreviewCard part={call()} />)

    await act(async () => {
      document.documentElement.classList.remove('dark')
    })

    expect(inlineFrame().getAttribute('srcdoc')).toBe(previewDocument(TABLE, 'light'))
  })

  it('is 160 px tall before the document reports its height', () => {
    render(<PreviewCard part={call()} />)

    expect(inlineFrame().style.height).toBe('160px')
  })

  it('takes the height the document reports', () => {
    render(<PreviewCard part={call()} />)

    reportHeight(inlineFrame().contentWindow, 300)

    expect(inlineFrame().style.height).toBe('300px')
  })

  it('stops growing at 480 px', () => {
    render(<PreviewCard part={call()} />)

    reportHeight(inlineFrame().contentWindow, 2_000)

    expect(inlineFrame().style.height).toBe('480px')
  })

  it('ignores a height message from another window', () => {
    render(<PreviewCard part={call()} />)

    reportHeight(window, 300)

    expect(inlineFrame().style.height).toBe('160px')
  })

  it('opens the document in a dialog titled with the preview title when Expand is pressed', () => {
    render(<PreviewCard part={call()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))

    const dialog = screen.getByRole('dialog', { name: 'Totals' })
    const frame = dialog.querySelector('iframe')
    expect(frame?.getAttribute('srcdoc')).toBe(previewDocument(TABLE, 'light'))
  })
})
