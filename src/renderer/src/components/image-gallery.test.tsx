// @vitest-environment jsdom

import { HotkeyManager } from '@tanstack/react-hotkeys'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageAttribution, ImageGallery } from './image-gallery'
import { LocalImage } from './local-image'

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  Reflect.deleteProperty(globalThis, 'ResizeObserver')
})

const A = 'C:/shots/a.png'
const B = 'C:/shots/b.png'
const C = 'C:/shots/c.png'
const D = 'C:/shots/d.png'

function Transcript({ paths }: { readonly paths: ReadonlyArray<string> }): React.JSX.Element {
  return (
    <ImageGallery label="Images in this thread">
      {paths.map((path, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a test transcript may draw one path twice
        <LocalImage key={`${path}-${index}`} path={path} size="thumbnail" />
      ))}
    </ImageGallery>
  )
}

function Keyed({ generation }: { readonly generation: number }): React.JSX.Element {
  return (
    <ImageGallery label="Images in this thread">
      <LocalImage key={generation} path={A} size="thumbnail" />
      <LocalImage path={B} size="thumbnail" />
    </ImageGallery>
  )
}

const viewer = () => screen.getByRole('dialog')
const shownImage = () => within(viewer()).getByRole('heading').textContent
const thumbnails = () => within(viewer()).getAllByRole('button', { name: /^Show / })
const press = (key: string) => fireEvent.keyDown(document, { key })
const openTranscriptImage = (name: string) =>
  fireEvent.click(screen.getAllByRole('button', { name: `Open ${name}` })[0] as HTMLElement)

describe('ImageGallery', () => {
  it('shows the next image on → and stays open', () => {
    render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('b.png')

    press('ArrowRight')

    expect(shownImage()).toBe('c.png')
  })

  it('shows the first image after → then ← twice from the second', () => {
    render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('b.png')

    press('ArrowRight')
    press('ArrowLeft')
    press('ArrowLeft')

    expect(shownImage()).toBe('a.png')
  })

  it('stays on the last image on →, because the list does not wrap', () => {
    render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('c.png')

    press('ArrowRight')

    expect(shownImage()).toBe('c.png')
  })

  it('shows the image of a clicked thumbnail', () => {
    render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('c.png')

    fireEvent.click(within(viewer()).getByRole('button', { name: 'Show a.png' }))

    expect(shownImage()).toBe('a.png')
  })

  it('marks the shown image in the strip and states its position', () => {
    render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('b.png')

    const current = thumbnails().filter((thumbnail) => thumbnail.ariaCurrent === 'true')

    expect(current.map((thumbnail) => thumbnail.getAttribute('aria-label'))).toEqual(['Show b.png'])
    expect(viewer().textContent).toContain('2 of 3')
  })

  it('adds an image drawn while open to the strip without changing the shown image', () => {
    const { rerender } = render(<Transcript paths={[A, B, C]} />)
    openTranscriptImage('b.png')

    rerender(<Transcript paths={[A, B, C, D]} />)

    expect(thumbnails()).toHaveLength(4)
    expect(shownImage()).toBe('b.png')
  })

  it('orders the strip by position in the document, not by when an image was drawn', () => {
    const { rerender } = render(<Transcript paths={[A, C]} />)
    openTranscriptImage('a.png')

    rerender(<Transcript paths={[A, B, C]} />)

    expect(thumbnails().map((thumbnail) => thumbnail.getAttribute('aria-label'))).toEqual([
      'Show a.png',
      'Show b.png',
      'Show c.png'
    ])
  })

  it('shows an image drawn twice once in the strip', () => {
    render(<Transcript paths={[A, B, A, C]} />)
    openTranscriptImage('b.png')

    expect(thumbnails()).toHaveLength(3)
  })

  it('names who added each image on its thumbnail and in the header', () => {
    render(
      <ImageGallery label="Images in this thread">
        <ImageAttribution label="You">
          <LocalImage path={A} size="thumbnail" />
        </ImageAttribution>
        <ImageAttribution label="Agent">
          <LocalImage path={B} size="thumbnail" />
        </ImageAttribution>
      </ImageGallery>
    )
    openTranscriptImage('a.png')

    expect(thumbnails().map((thumbnail) => thumbnail.getAttribute('aria-label'))).toEqual([
      'Show a.png, added by You',
      'Show b.png, added by Agent'
    ])
    expect(within(viewer()).getByText('Added by You')).toBeTruthy()
  })

  it('closes when the shown image leaves the transcript, and stays closed when it returns', () => {
    const { rerender } = render(<Transcript paths={[A, B]} />)
    openTranscriptImage('a.png')

    rerender(<Transcript paths={[B]} />)
    const closedAfterRemoval = screen.queryByRole('dialog')
    rerender(<Transcript paths={[A, B]} />)

    expect(closedAfterRemoval).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('stays open when the shown image is drawn again by a new element in one update', () => {
    const { rerender } = render(<Keyed generation={1} />)
    openTranscriptImage('a.png')

    rerender(<Keyed generation={2} />)

    expect(shownImage()).toBe('a.png')
  })

  it('stays open when the shown image fails to load in the transcript', () => {
    render(<Transcript paths={[A, B]} />)
    openTranscriptImage('a.png')
    const transcriptImage = document.querySelector(
      'button[aria-label="Open a.png"] img'
    ) as HTMLElement

    fireEvent.error(transcriptImage)

    expect(shownImage()).toBe('a.png')
  })

  it('returns focus to the clicked image when closed with Escape', async () => {
    render(<Transcript paths={[A, B]} />)
    const clicked = screen.getByRole('button', { name: 'Open b.png' })
    clicked.focus()
    fireEvent.click(clicked)

    await act(async () => {
      fireEvent.keyDown(viewer(), { key: 'Escape' })
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(clicked)
  })

  it('does not reopen on → pressed after Escape', async () => {
    render(<Transcript paths={[A, B]} />)
    openTranscriptImage('a.png')

    await act(async () => {
      fireEvent.keyDown(viewer(), { key: 'Escape' })
      press('ArrowRight')
    })

    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('ImageGallery zoom', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1000)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const loadShownImage = (name: string) =>
    fireEvent.load(within(viewer()).getByRole('img', { name }))
  const zoomLevel = () =>
    within(viewer()).getByRole('button', { name: /fit to window$/ }).textContent

  it('zooms the shown image on + inside the viewer', () => {
    render(<Transcript paths={[A, B]} />)
    openTranscriptImage('a.png')
    loadShownImage('a.png')

    press('+')

    expect(zoomLevel()).toBe(`${Math.round(50 * 1.25)}%`)
  })

  it('shows the next image at fit after zooming the current one', () => {
    render(<Transcript paths={[A, B]} />)
    openTranscriptImage('a.png')
    loadShownImage('a.png')
    press('+')

    press('ArrowRight')
    loadShownImage('b.png')

    expect(zoomLevel()).toBe('50%')
  })

  it('shows no zoom controls for an image that is no longer on disk', () => {
    render(<Transcript paths={[A]} />)
    openTranscriptImage('a.png')

    fireEvent.error(within(viewer()).getByRole('img', { name: 'a.png' }))

    expect(within(viewer()).queryByRole('button', { name: 'Zoom in' })).toBeNull()
  })
})

describe('LocalImage outside a gallery', () => {
  it('opens its own dialog with only that image', () => {
    render(<LocalImage path={A} size="panel" />)

    fireEvent.click(screen.getByRole('button', { name: 'Open a.png' }))

    expect(within(viewer()).queryAllByRole('button', { name: /^Show / })).toHaveLength(0)
    expect(viewer().textContent).toContain(A)
  })
})
