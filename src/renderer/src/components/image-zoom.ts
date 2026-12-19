/** A width and height in CSS pixels. */
export interface Size {
  readonly width: number
  readonly height: number
}

/** A point or offset in CSS pixels, measured from the centre of the viewport. */
export interface Point {
  readonly x: number
  readonly y: number
}

/** An image's natural size and the size of the viewport it is shown in. */
export interface ZoomFrame {
  readonly natural: Size
  readonly viewport: Size
}

/**
 * How an image is shown: `scale` is the rendered size divided by the natural size, and `x`/`y`
 * is the offset of the image's centre from the viewport's centre.
 */
export interface ZoomView extends Point {
  readonly scale: number
}

const MAX_NATURAL_SCALE = 8

/** Returns the view that shows the whole image as large as the viewport allows, centred. */
export function fitView(frame: ZoomFrame): ZoomView {
  const scale = Math.min(
    frame.viewport.width / frame.natural.width,
    frame.viewport.height / frame.natural.height
  )
  return { scale, x: 0, y: 0 }
}

/** Returns the largest scale a view may reach: 800% of natural size, or the fit scale if larger. */
export function maxScale(frame: ZoomFrame): number {
  return Math.max(MAX_NATURAL_SCALE, fitView(frame).scale)
}

const clampAxis = (offset: number, natural: number, viewport: number, scale: number) => {
  const limit = Math.max(0, (natural * scale - viewport) / 2)
  return Math.min(limit, Math.max(-limit, offset))
}

const clampOffset = (frame: ZoomFrame, view: ZoomView): ZoomView => ({
  scale: view.scale,
  x: clampAxis(view.x, frame.natural.width, frame.viewport.width, view.scale) || 0,
  y: clampAxis(view.y, frame.natural.height, frame.viewport.height, view.scale) || 0
})

/**
 * Returns `view` rescaled to `scale`, clamped between fit and {@link maxScale}, keeping the image
 * pixel under `point` at `point`. The image is kept covering the viewport on every axis it fills.
 */
export function zoomTo(frame: ZoomFrame, view: ZoomView, scale: number, point: Point): ZoomView {
  const next = Math.min(maxScale(frame), Math.max(fitView(frame).scale, scale))
  const ratio = next / view.scale
  return clampOffset(frame, {
    scale: next,
    x: point.x - (point.x - view.x) * ratio,
    y: point.y - (point.y - view.y) * ratio
  })
}

/** Returns `view` moved by `delta`, stopping where an image edge meets the viewport edge. */
export function panBy(frame: ZoomFrame, view: ZoomView, delta: Point): ZoomView {
  return clampOffset(frame, { scale: view.scale, x: view.x + delta.x, y: view.y + delta.y })
}
