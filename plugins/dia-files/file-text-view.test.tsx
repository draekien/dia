// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileTextView, ROW_HEIGHT } from './file-text-view'
import { PlainLines } from './plain-lines'

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  useProvided: () => undefined
}))

const VIEWPORT = 400

const scrollTo = vi.fn()

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  for (const property of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, property, {
      configurable: true,
      get: () => VIEWPORT
    })
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const content = this.firstElementChild
      return content instanceof HTMLElement ? Number.parseFloat(content.style.height) || 0 : 0
    }
  })
  Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo
})

beforeEach(() => scrollTo.mockClear())
afterEach(cleanup)

const numbered = (count: number): string =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

const linesOf = (text: string): PlainLines => {
  const lines = new PlainLines()
  lines.append(text)
  return lines
}

const drawnLines = (): ReadonlyArray<Element> => [...document.querySelectorAll('[data-line]')]

const scrolledTops = (): ReadonlyArray<unknown> =>
  scrollTo.mock.calls.map(([options]) => (options as ScrollToOptions).top)

const centredTop = (line: number): number => (line - 1) * ROW_HEIGHT - (VIEWPORT - ROW_HEIGHT) / 2

const scrollViewTo = (top: number) => {
  const view = document.querySelector('.overflow-auto')
  if (view === null) throw new Error('no scroll view')
  view.scrollTop = top
  fireEvent.scroll(view)
}

describe('FileTextView', () => {
  it('keeps fewer than 200 line elements in the DOM for a 50,000-line file', () => {
    render(<FileTextView lines={linesOf(numbered(50_000))} complete line={undefined} request={1} />)

    expect(drawnLines().length).toBeGreaterThan(0)
    expect(drawnLines().length).toBeLessThan(200)
  })

  it('draws the first lines before the rest of the file has arrived', () => {
    const lines = linesOf('line 1\nline 2\n')

    render(<FileTextView lines={lines} complete={false} line={undefined} request={1} />)

    expect(drawnLines().map((line) => line.textContent)).toEqual(['line 1', 'line 2', ''])
  })

  it('draws lines appended after it first rendered', () => {
    const lines = linesOf('line 1\n')
    render(<FileTextView lines={lines} complete={false} line={undefined} request={1} />)

    act(() => lines.append('line 2\n'))

    expect(drawnLines().map((line) => line.textContent)).toEqual(['line 1', 'line 2', ''])
  })

  it('scrolls the requested line to the middle of the view and marks it', () => {
    render(<FileTextView lines={linesOf(numbered(50_000))} complete line={40_000} request={1} />)

    expect(scrolledTops().at(-1)).toBe(centredTop(40_000))
    scrollViewTo(centredTop(40_000))
    const marked = document.querySelector('[data-mark="highlighted"]')
    expect(marked?.getAttribute('data-line')).toBe('40000')
  })

  it('scrolls once the requested line arrives, and not before', () => {
    const lines = linesOf(numbered(100))
    render(<FileTextView lines={lines} complete={false} line={500} request={1} />)
    expect(scrolledTops()).not.toContain(centredTop(500))

    act(() => lines.append(`\n${numbered(1_000)}`))

    expect(scrolledTops().at(-1)).toBe(centredTop(500))
  })

  it('scrolls again when the same line is requested again', () => {
    const lines = linesOf(numbered(1_000))
    const view = render(<FileTextView lines={lines} complete line={500} request={1} />)
    const before = scrollTo.mock.calls.length

    view.rerender(<FileTextView lines={lines} complete line={500} request={2} />)

    expect(scrollTo.mock.calls.length).toBeGreaterThan(before)
  })

  it('scrolls to the last line and marks nothing when a complete file is shorter than the line', () => {
    render(<FileTextView lines={linesOf(numbered(1_000))} complete line={5_000} request={1} />)

    const lastRowAtBottom = 1_000 * ROW_HEIGHT - VIEWPORT
    expect(scrolledTops().at(-1)).toBe(lastRowAtBottom)
    expect(document.querySelector('[data-mark]')).toBeNull()
  })
})
