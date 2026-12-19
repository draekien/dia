import { Button } from '@renderer/components/button'
import { cn } from '@renderer/lib/cn'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { Effect } from 'effect'
import { Minus, Plus } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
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

const logDebug = (message: string, data: object) => Effect.runSync(Effect.logDebug(message, data))

const settle = (frame: ZoomFrame, zoom: ZoomView | undefined): ZoomView =>
  zoom === undefined ? fitView(frame) : zoomTo(frame, zoom, zoom.scale, CENTRE)

const from =
  (frame: ZoomFrame, change: (frame: ZoomFrame, view: ZoomView) => ZoomView) =>
  (zoom: ZoomView | undefined): ZoomView | undefined => {
    const next = change(frame, settle(frame, zoom))
    return next.scale > fitView(frame).scale ? next : undefined
  }

const pointIn = (element: HTMLElement, clientX: number, clientY: number): Point => {
  const rect = element.getBoundingClientRect()
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
}

function useElementSize<T extends HTMLElement>(): [React.RefObject<T | null>, Size | undefined] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<Size>()
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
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
 * pointer, and double-click. While zoomed past fit, dragging or a plain wheel pans it. A new `src`
 * starts again at fit. Give it a parent with a bounded height.
 */
export function ZoomableImage(props: ZoomableImageProps): React.JSX.Element {
  return <ZoomSurface key={props.src} {...props} />
}

function ZoomSurface({ src, alt, onError }: ZoomableImageProps): React.JSX.Element {
  const [viewportRef, viewport] = useElementSize<HTMLDivElement>()
  const [natural, setNatural] = useState<Size>()
  const [zoom, setZoom] = useState<ZoomView>()
  const drag = useRef<Point & { readonly pointerId: number }>(undefined)

  const frame = natural !== undefined && viewport !== undefined ? { natural, viewport } : undefined
  const layout = frame === undefined ? undefined : { frame, view: settle(frame, zoom) }
  const zoomed = layout !== undefined && layout.view.scale > fitView(layout.frame).scale
  const atMax = layout !== undefined && layout.view.scale >= maxScale(layout.frame)

  const change = (next: (frame: ZoomFrame, view: ZoomView) => ZoomView) => {
    if (frame !== undefined) setZoom(from(frame, next))
  }
  const stepBy = (factor: number) => {
    logDebug('Image zoom stepped', { factor })
    change((at, view) => zoomTo(at, view, view.scale * factor, CENTRE))
  }
  const zoomIn = () => stepBy(ZOOM_STEP)
  const zoomOut = () => stepBy(1 / ZOOM_STEP)
  const resetToFit = () => {
    logDebug('Image zoom reset to fit', {})
    setZoom(undefined)
  }

  useHotkey(ZOOM_IN_HOTKEY, zoomIn, { enabled: layout !== undefined && !atMax })
  useHotkey(ZOOM_OUT_HOTKEY, zoomOut, { enabled: zoomed })
  useHotkey(FIT_HOTKEY, resetToFit, { enabled: zoomed })

  const onWheel = useEffectEvent((event: WheelEvent, element: HTMLElement) => {
    if (event.ctrlKey) {
      event.preventDefault()
      const point = pointIn(element, event.clientX, event.clientY)
      const factor = ZOOM_STEP ** (-event.deltaY / WHEEL_NOTCH)
      change((at, view) => zoomTo(at, view, view.scale * factor, point))
      return
    }
    if (!zoomed) return
    event.preventDefault()
    change((at, view) => panBy(at, view, { x: -event.deltaX, y: -event.deltaY }))
  })
  useEffect(() => {
    const element = viewportRef.current
    if (element === null) return
    const listener = (event: WheelEvent) => onWheel(event, element)
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [viewportRef])

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (zoomed) return resetToFit()
    logDebug('Image zoomed to natural size', {})
    const point = pointIn(event.currentTarget, event.clientX, event.clientY)
    change((at, view) => zoomTo(at, view, 1, point))
  }
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!zoomed || event.button !== 0 || drag.current !== undefined) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const last = drag.current
    if (last === undefined || event.pointerId !== last.pointerId) return
    drag.current = { pointerId: last.pointerId, x: event.clientX, y: event.clientY }
    change((at, view) => panBy(at, view, { x: event.clientX - last.x, y: event.clientY - last.y }))
  }
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === drag.current?.pointerId) drag.current = undefined
  }

  const width = layout === undefined ? 0 : layout.frame.natural.width * layout.view.scale
  const height = layout === undefined ? 0 : layout.frame.natural.height * layout.view.scale

  return (
    <div className="relative min-h-0 min-w-0 flex-1 self-stretch">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer zoom and pan only; the zoom bar buttons and keys offer every action to the keyboard */}
      <div
        ref={viewportRef}
        className={cn(
          'absolute inset-0 touch-none overflow-hidden rounded-md',
          zoomed && 'cursor-grab active:cursor-grabbing'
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
            layout === undefined
              ? 'size-full object-contain'
              : 'absolute top-1/2 left-1/2 max-w-none'
          )}
          style={
            layout === undefined
              ? undefined
              : {
                  width,
                  height,
                  marginLeft: -width / 2,
                  marginTop: -height / 2,
                  transform: `translate(${layout.view.x}px, ${layout.view.y}px)`
                }
          }
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            if (naturalWidth > 0 && naturalHeight > 0)
              setNatural({ width: naturalWidth, height: naturalHeight })
          }}
          onError={onError}
        />
      </div>
      {layout !== undefined && (
        <ZoomBar
          percent={Math.round(layout.view.scale * 100)}
          zoomed={zoomed}
          atMax={atMax}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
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
    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg border bg-background p-1 shadow-md">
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
        aria-label={`${percent}%, fit to window`}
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
