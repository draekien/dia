// @vitest-environment jsdom

import { HotkeyManager } from '@tanstack/react-hotkeys'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZoomableImage } from './zoomable-image'

const VIEWPORT = 500
const NATURAL = 1000
const FIT_PERCENT = (VIEWPORT / NATURAL) * 100
const STEP = 1.25

const resizeCallbacks = new Set<() => void>()
const resizeViewport = (side: number) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(side)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(side)
  act(() => {
    for (const notify of resizeCallbacks) notify()
  })
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    readonly #notify: () => void
    constructor(callback: ResizeObserverCallback) {
      this.#notify = () => callback([], this)
    }
    observe() {
      resizeCallbacks.add(this.#notify)
    }
    unobserve() {}
    disconnect() {
      resizeCallbacks.delete(this.#notify)
    }
  }
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(VIEWPORT)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEWPORT)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: VIEWPORT, height: VIEWPORT })
  )
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(NATURAL)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(NATURAL)
  Element.prototype.setPointerCapture = () => {}
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  HotkeyManager.resetInstance()
  Reflect.deleteProperty(globalThis, 'ResizeObserver')
  Reflect.deleteProperty(Element.prototype, 'setPointerCapture')
})

const showLoaded = () => {
  render(<ZoomableImage src="C:/shots/a.png" alt="a.png" />)
  fireEvent.load(screen.getByRole('img', { name: 'a.png' }))
}

const zoomLevel = () => screen.getByRole('button', { name: /fit to window$/ }).textContent
const zoomIn = () => screen.getByRole('button', { name: 'Zoom in' })
const zoomOut = () => screen.getByRole('button', { name: 'Zoom out' })
const surface = () => screen.getByRole('img', { name: 'a.png' }).parentElement as HTMLElement
const offset = () => screen.getByRole('img', { name: 'a.png' }).style.transform
const press = (key: string) => fireEvent.keyDown(document, { key })
const centre = VIEWPORT / 2

describe('ZoomableImage', () => {
  it('shows a loaded image at fit, with zoom out disabled', () => {
    showLoaded()

    expect([zoomLevel(), zoomOut()]).toEqual([
      `${FIT_PERCENT}%`,
      expect.objectContaining({ disabled: true })
    ])
  })

  it('zooms in one step on +', () => {
    showLoaded()

    press('+')

    expect(zoomLevel()).toBe(`${Math.round(FIT_PERCENT * STEP)}%`)
  })

  it('zooms in once per press when two presses arrive before a render', () => {
    showLoaded()

    act(() => {
      press('+')
      press('+')
    })

    expect(zoomLevel()).toBe(`${Math.round(FIT_PERCENT * STEP * STEP)}%`)
  })

  it('zooms in one step on =, the unshifted + key', () => {
    showLoaded()

    press('=')

    expect(zoomLevel()).toBe(`${Math.round(FIT_PERCENT * STEP)}%`)
  })

  it('zooms back out one step on Zoom out after Zoom in', () => {
    showLoaded()

    fireEvent.click(zoomIn())
    fireEvent.click(zoomIn())
    fireEvent.click(zoomOut())

    expect(zoomLevel()).toBe(`${Math.round(FIT_PERCENT * STEP)}%`)
  })

  it('zooms out one step on -', () => {
    showLoaded()

    press('+')
    press('+')
    press('-')

    expect(zoomLevel()).toBe(`${Math.round(FIT_PERCENT * STEP)}%`)
  })

  it('returns to fit on 0', () => {
    showLoaded()
    press('+')

    press('0')

    expect(zoomLevel()).toBe(`${FIT_PERCENT}%`)
  })

  it('stays at fit when the viewport shrinks after zooming back out to fit', () => {
    showLoaded()
    press('+')
    press('-')

    resizeViewport(VIEWPORT * 0.8)

    expect([zoomLevel(), zoomOut()]).toEqual([
      `${FIT_PERCENT * 0.8}%`,
      expect.objectContaining({ disabled: true })
    ])
  })

  it('acts at fit when the viewport grows past the zoomed size', () => {
    showLoaded()
    press('+')

    resizeViewport(NATURAL)

    expect([zoomLevel(), zoomOut()]).toEqual(['100%', expect.objectContaining({ disabled: true })])
  })

  it('shows an image with no natural size at fit, with no zoom bar', () => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(0)

    showLoaded()

    const image = screen.getByRole('img', { name: 'a.png' })
    expect([image.style.width, screen.queryByRole('button', { name: 'Zoom in' })]).toEqual([
      '',
      null
    ])
  })

  it('does not pan on a right-button drag', () => {
    showLoaded()
    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    fireEvent.pointerDown(surface(), { pointerId: 1, button: 2, clientX: centre, clientY: centre })
    fireEvent.pointerMove(surface(), { pointerId: 1, clientX: centre + 40, clientY: centre })

    expect(offset()).toBe('translate(0px, 0px)')
  })

  it('ignores a second pointer while the first one drags', () => {
    showLoaded()
    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: centre, clientY: centre })
    fireEvent.pointerDown(surface(), { pointerId: 2, clientX: centre + 200, clientY: centre })
    fireEvent.pointerMove(surface(), { pointerId: 2, clientX: centre + 240, clientY: centre })

    expect(offset()).toBe('translate(0px, 0px)')
  })

  it('keeps dragging after a second pointer lifts', () => {
    showLoaded()
    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: centre, clientY: centre })
    fireEvent.pointerDown(surface(), { pointerId: 2, clientX: centre + 200, clientY: centre })
    fireEvent.pointerUp(surface(), { pointerId: 2 })
    fireEvent.pointerMove(surface(), { pointerId: 1, clientX: centre + 40, clientY: centre })

    expect(offset()).toBe('translate(40px, 0px)')
  })

  it('returns to fit when the zoom level is clicked', () => {
    showLoaded()
    press('+')

    fireEvent.click(screen.getByRole('button', { name: /fit to window$/ }))

    expect(zoomLevel()).toBe(`${FIT_PERCENT}%`)
  })

  it('stops at 800% and disables Zoom in there', () => {
    showLoaded()

    for (let step = 0; step < 20; step++) press('+')

    expect([zoomLevel(), zoomIn()]).toEqual(['800%', expect.objectContaining({ disabled: true })])
  })

  it('zooms one step per wheel notch with Ctrl held, keeping the pixel under the pointer', () => {
    showLoaded()
    const pointerFromCentre = 100

    fireEvent.wheel(surface(), {
      deltaY: -100,
      ctrlKey: true,
      clientX: centre + pointerFromCentre,
      clientY: centre
    })

    const shift = pointerFromCentre - pointerFromCentre * STEP
    expect([zoomLevel(), offset()]).toEqual([
      `${Math.round(FIT_PERCENT * STEP)}%`,
      `translate(${shift}px, 0px)`
    ])
  })

  it('goes from fit to 100% on double-click, keeping the pixel under the pointer', () => {
    showLoaded()
    const pointerFromCentre = 100

    fireEvent.doubleClick(surface(), { clientX: centre + pointerFromCentre, clientY: centre })

    const shift = pointerFromCentre - pointerFromCentre * (100 / FIT_PERCENT)
    expect([zoomLevel(), offset()]).toEqual(['100%', `translate(${shift}px, 0px)`])
  })

  it('returns to fit on double-click while zoomed', () => {
    showLoaded()
    press('+')

    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    expect(zoomLevel()).toBe(`${FIT_PERCENT}%`)
  })

  it('pans by dragging while zoomed, stopping at the image edge', () => {
    showLoaded()
    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    fireEvent.pointerDown(surface(), { pointerId: 1, clientX: centre, clientY: centre })
    fireEvent.pointerMove(surface(), { pointerId: 1, clientX: centre + 1000, clientY: centre + 40 })
    fireEvent.pointerUp(surface(), { pointerId: 1 })

    const edge = (NATURAL - VIEWPORT) / 2
    expect(offset()).toBe(`translate(${edge}px, 40px)`)
  })

  it('pans by plain wheel while zoomed', () => {
    showLoaded()
    fireEvent.doubleClick(surface(), { clientX: centre, clientY: centre })

    fireEvent.wheel(surface(), { deltaX: 30, deltaY: 60 })

    expect(offset()).toBe('translate(-30px, -60px)')
  })
})
