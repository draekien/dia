import { Button } from '@renderer/components/button'
import { cn } from '@renderer/lib/cn'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { Effect } from 'effect'
import { Minus, Plus } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  fitView,
  maxScale,
  type Point,
  panBy,
  type Size,
  type ZoomFrame,
  type ZoomView,
  zoomTo
} from './image-zoom'

const ZOOM_STEP = 1.25
const WHEEL_NOTCH = 100
const CENTRE: Point = { x: 0, y: 0 }
const ZOOM_IN_HOTKEY = { default: '+', alternates: ['='] } as const
const ZOOM_OUT_HOTKEY = '-'
const FIT_HOTKEY = '0'

const logZoom = (message: string, view: ZoomView) =>
  Effect.runSync(Effect.logDebug(message, { percent: Math.round(view.scale * 100) }))

const settle = (frame: ZoomFrame, zoom: ZoomView | undefined): ZoomView =>
  zoom === undefined ? fitView(frame) : zoomTo(frame, zoom, zoom.scale, CENTRE)

const pointIn = (element: HTMLElement, clientX: number, clientY: number): Point => {
  const rect = element.getBoundingClientRect()
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
}

function useViewportSize(viewport: React.RefObject<HTMLElement | null>): Size | undefined {
  const [size, setSize] = useState<Size>()
  useLayoutEffect(() => {
    const element = viewport.current
    if (element === null) return
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [viewport])
  return size
}

/** Props of {@link ZoomableImage}. */
export interface ZoomableImageProps {
  readonly src: string
  readonly alt: string
  readonly onError?: () => void
}

/**
 * An image that fills its container at fit size and can be zoomed from fit up to 800% of its
 * natural size: with the zoom buttons, the `+`/`=`, `-` and `0` keys, Ctrl+wheel or a pinch at the
 * pointer, and double-click. While zoomed past fit, dragging or a plain wheel pans it. Remount it
 * with a new `key` to start again at fit. Give it a parent with a bounded height.
 */
export function ZoomableImage({ src, alt, onError }: ZoomableImageProps): React.JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const viewport = useViewportSize(viewportRef)
  const [natural, setNatural] = useState<Size>()
  const [zoom, setZoom] = useState<ZoomView>()
  const [dragging, setDragging] = useState(false)
  const lastPointer = useRef<Point>(undefined)

  const frame = natural !== undefined && viewport !== undefined ? { natural, viewport } : undefined
  const view = frame === undefined ? undefined : settle(frame, zoom)
  const fitScale = frame === undefined ? undefined : fitView(frame).scale
  const zoomed = view !== undefined && fitScale !== undefined && view.scale > fitScale
  const atMax = frame !== undefined && view !== undefined && view.scale >= maxScale(frame)

  const change = (next: (frame: ZoomFrame, view: ZoomView) => ZoomView) => {
    if (frame === undefined) return
    setZoom((current) => next(frame, settle(frame, current)))
  }
  const stepBy = (factor: number) => {
    if (frame === undefined || view === undefined) return
    const next = zoomTo(frame, view, view.scale * factor, CENTRE)
    logZoom('Image zoom stepped', next)
    setZoom(next)
  }
  const resetToFit = () => {
    if (view !== undefined) logZoom('Image zoom reset to fit', view)
    setZoom(undefined)
  }

  useHotkey(ZOOM_IN_HOTKEY, () => stepBy(ZOOM_STEP), { enabled: frame !== undefined && !atMax })
  useHotkey(ZOOM_OUT_HOTKEY, () => stepBy(1 / ZOOM_STEP), { enabled: zoomed })
  useHotkey(FIT_HOTKEY, resetToFit, { enabled: zoomed })

  useEffect(() => {
    const element = viewportRef.current
    if (element === null || natural === undefined || viewport === undefined) return
    const frame = { natural, viewport }
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault()
        const point = pointIn(element, event.clientX, event.clientY)
        setZoom((current) => {
          const base = settle(frame, current)
          return zoomTo(frame, base, base.scale * ZOOM_STEP ** (-event.deltaY / WHEEL_NOTCH), point)
        })
        return
      }
      if (!zoomed) return
      event.preventDefault()
      setZoom((current) =>
        panBy(frame, settle(frame, current), { x: -event.deltaX, y: -event.deltaY })
      )
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [natural, viewport, zoomed])

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (frame === undefined || view === undefined) return
    if (zoomed) return resetToFit()
    const next = zoomTo(frame, view, 1, pointIn(event.currentTarget, event.clientX, event.clientY))
    logZoom('Image zoomed to natural size', next)
    setZoom(next)
  }
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!zoomed) return
    event.currentTarget.setPointerCapture(event.pointerId)
    lastPointer.current = { x: event.clientX, y: event.clientY }
    setDragging(true)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const last = lastPointer.current
    if (last === undefined) return
    lastPointer.current = { x: event.clientX, y: event.clientY }
    change((current, base) =>
      panBy(current, base, { x: event.clientX - last.x, y: event.clientY - last.y })
    )
  }
  const endDrag = () => {
    lastPointer.current = undefined
    setDragging(false)
  }

  return (
    <div className="relative min-h-0 min-w-0 flex-1 self-stretch">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer zoom and pan only; the zoom bar buttons and keys offer every action to the keyboard */}
      <div
        ref={viewportRef}
        className={cn(
          'absolute inset-0 touch-none overflow-hidden rounded-md',
          zoomed && 'cursor-grab',
          dragging && 'cursor-grabbing'
        )}
        onDoubleClick={onDoubleClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={cn(
            'select-none',
            frame === undefined
              ? 'size-full object-contain'
              : 'absolute top-1/2 left-1/2 max-w-none'
          )}
          style={
            frame === undefined || view === undefined
              ? undefined
              : {
                  width: frame.natural.width * view.scale,
                  height: frame.natural.height * view.scale,
                  marginLeft: (-frame.natural.width * view.scale) / 2,
                  marginTop: (-frame.natural.height * view.scale) / 2,
                  transform: `translate(${view.x}px, ${view.y}px)`
                }
          }
          onLoad={(event) =>
            setNatural({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight
            })
          }
          onError={onError}
        />
      </div>
      {view !== undefined && (
        <ZoomBar
          percent={Math.round(view.scale * 100)}
          zoomed={zoomed}
          atMax={atMax}
          onZoomIn={() => stepBy(ZOOM_STEP)}
          onZoomOut={() => stepBy(1 / ZOOM_STEP)}
          onFit={resetToFit}
        />
      )}
    </div>
  )
}

function ZoomBar({
  percent,
  zoomed,
  atMax,
  onZoomIn,
  onZoomOut,
  onFit
}: {
  readonly percent: number
  readonly zoomed: boolean
  readonly atMax: boolean
  readonly onZoomIn: () => void
  readonly onZoomOut: () => void
  readonly onFit: () => void
}): React.JSX.Element {
  const format = useFormatForDisplay()
  return (
    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg border bg-background p-1 shadow-sm">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Zoom out"
        title={`Zoom out (${format(ZOOM_OUT_HOTKEY)})`}
        disabled={!zoomed}
        onClick={onZoomOut}
      >
        <Minus />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="min-w-14 justify-center tabular-nums"
        aria-label={`Fit to window, zoom ${percent}%`}
        title={`Fit to window (${format(FIT_HOTKEY)})`}
        onClick={onFit}
      >
        {percent}%
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Zoom in"
        title={`Zoom in (${format(ZOOM_IN_HOTKEY.default)})`}
        disabled={atMax}
        onClick={onZoomIn}
      >
        <Plus />
      </Button>
    </div>
  )
}
