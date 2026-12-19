import { describe, expect, it } from 'vitest'
import { fitView, maxScale, panBy, zoomTo } from './image-zoom'

const naturalSide = 1000
const viewportSide = 500
const square = {
  natural: { width: naturalSide, height: naturalSide },
  viewport: { width: viewportSide, height: viewportSide }
}
const squareFitScale = viewportSide / naturalSide

describe('fitView', () => {
  it('scales a large image down until its longer side fits', () => {
    const frame = { natural: { width: 1000, height: 500 }, viewport: { width: 500, height: 500 } }

    expect(fitView(frame)).toEqual({ scale: 500 / 1000, x: 0, y: 0 })
  })

  it('scales a small image up until its tighter side fills the viewport', () => {
    const frame = { natural: { width: 100, height: 100 }, viewport: { width: 400, height: 300 } }

    expect(fitView(frame).scale).toBe(300 / 100)
  })
})

describe('maxScale', () => {
  it('allows up to 800% of the natural size', () => {
    expect(maxScale(square)).toBe(8)
  })

  it('is the fit scale when fitting already enlarges an image past 800%', () => {
    const tiny = { natural: { width: 10, height: 10 }, viewport: { width: 500, height: 500 } }

    expect(maxScale(tiny)).toBe(500 / 10)
  })
})

describe('zoomTo', () => {
  it('keeps the image point under the pointer in place', () => {
    const pointer = { x: 100, y: 50 }
    const imagePoint = { x: pointer.x / squareFitScale, y: pointer.y / squareFitScale }

    const view = zoomTo(square, fitView(square), 1, pointer)

    expect(view).toEqual({ scale: 1, x: pointer.x - imagePoint.x, y: pointer.y - imagePoint.y })
  })

  it('does not zoom out past fit, and recentres the image there', () => {
    expect(zoomTo(square, { scale: 1, x: 100, y: 0 }, 0.1, { x: 0, y: 0 })).toEqual({
      scale: squareFitScale,
      x: 0,
      y: 0
    })
  })

  it('does not zoom in past the maximum', () => {
    expect(zoomTo(square, fitView(square), 50, { x: 0, y: 0 }).scale).toBe(8)
  })
})

describe('panBy', () => {
  it('stops where the image edge meets the viewport edge', () => {
    const edge = (naturalSide - viewportSide) / 2

    expect(panBy(square, { scale: 1, x: 0, y: 0 }, { x: 1000, y: -1000 })).toEqual({
      scale: 1,
      x: edge,
      y: -edge
    })
  })

  it('keeps an axis centred while the image is shorter than the viewport on it', () => {
    const wide = { natural: { width: 1000, height: 200 }, viewport: { width: 500, height: 500 } }

    expect(panBy(wide, { scale: 1, x: 0, y: 0 }, { x: 0, y: 80 }).y).toBe(0)
  })
})
