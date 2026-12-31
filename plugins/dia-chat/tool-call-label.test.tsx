// @vitest-environment jsdom
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { formatInputSize, ToolCallLabel } from './tool-call-label'

afterEach(cleanup)

describe('formatInputSize', () => {
  it.each([
    { bytes: 999, shown: '999 B' },
    { bytes: 1_000, shown: '1.0 KB' },
    { bytes: 10_977, shown: '11.0 KB' },
    { bytes: 999_949, shown: '999.9 KB' },
    { bytes: 999_950, shown: '1.0 MB' },
    { bytes: 1_250_000, shown: '1.3 MB' }
  ])('shows $bytes bytes as $shown', ({ bytes, shown }) => {
    expect(formatInputSize(bytes)).toBe(shown)
  })
})

describe('ToolCallLabel', () => {
  const writeCall = (fields: Partial<ToolCallPart>): ToolCallPart => ({
    type: 'tool-call',
    toolCallId: 'toolu_1',
    name: 'Write',
    state: 'running',
    ...fields
  })
  const labelText = (part: ToolCallPart): string =>
    render(<ToolCallLabel part={part} />).container.textContent ?? ''

  it('shows the size received so far while a running call’s input streams', () => {
    expect(labelText(writeCall({ inputBytes: 10_700 }))).toBe('Writereceiving input, 10.7 KB')
  })

  it('shows the input summary once the input has arrived', () => {
    expect(
      labelText(writeCall({ inputBytes: 10_700, input: { file_path: 'C:/a/numbers.txt' } }))
    ).toBe('Writenumbers.txt')
  })

  it('shows only the name for an arrived input with nothing to summarise', () => {
    expect(labelText(writeCall({ inputBytes: 512, input: {} }))).toBe('Write')
  })

  it('does not show a size on a finished call', () => {
    expect(labelText(writeCall({ state: 'done', inputBytes: 512 }))).toBe('Write')
  })
})
