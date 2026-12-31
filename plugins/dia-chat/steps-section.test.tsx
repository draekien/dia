// @vitest-environment jsdom
import type { ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StepsSection } from './steps-section'
import type { StepsSection as StepsSectionBlock } from './turn-steps'

afterEach(cleanup)

const read = (toolCallId: string, imagePaths?: ReadonlyArray<string>): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  name: 'Read',
  state: 'done',
  ...(imagePaths === undefined ? {} : { imagePaths })
})

const sectionOf = (...parts: ReadonlyArray<ToolCallPart>): StepsSectionBlock => ({
  type: 'steps',
  parts
})

const thumbnailNames = () =>
  screen
    .queryAllByRole('button', { name: /^Open / })
    .map((button) => button.getAttribute('aria-label'))

const renderSection = (section: StepsSectionBlock) =>
  render(
    <StepsSection section={section}>
      <p>rows</p>
    </StepsSection>
  )

describe('StepsSection image strip', () => {
  it('shows a thumbnail of each image the section’s calls showed, in order', () => {
    renderSection(
      sectionOf(read('r1', ['C:/shots/a.png']), read('r2'), read('r3', ['C:/shots/b.png']))
    )

    expect(thumbnailNames()).toEqual(['Open a.png', 'Open b.png'])
  })

  it('shows a file two calls showed once', () => {
    renderSection(sectionOf(read('r1', ['C:/shots/a.png']), read('r2', ['C:/shots/a.png'])))

    expect(thumbnailNames()).toEqual(['Open a.png'])
  })

  it('shows eight thumbnails and counts the rest as plain text', () => {
    const paths = Array.from({ length: 10 }, (_, index) => `C:/shots/${index}.png`)
    const { container } = renderSection(sectionOf(read('r1', paths)))

    expect(thumbnailNames()).toHaveLength(8)
    expect(container.textContent).toContain('+2')
  })

  it('leaves out the images of a call that is still running', () => {
    renderSection(sectionOf({ ...read('r1', ['C:/shots/a.png']), state: 'running' }))

    expect(thumbnailNames()).toEqual([])
  })

  it('draws no strip for a section that showed no images', () => {
    const { container } = renderSection(sectionOf(read('r1')))

    expect(container.querySelector('img')).toBeNull()
  })

  it('hides the strip only while the section’s own details element is open', () => {
    const { container } = renderSection(sectionOf(read('r1', ['C:/shots/a.png'])))
    const strip = screen.getByRole('button', { name: 'Open a.png' }).parentElement

    expect(container.firstElementChild?.classList.contains('group/steps-wrap')).toBe(true)
    expect(strip?.classList.contains('group-has-[>details[open]]/steps-wrap:hidden')).toBe(true)
    expect(strip?.closest('details')).toBeNull()
  })
})
