import { type RefObject, useEffect, useState } from 'react'

const reportedHeight = (data: unknown): number | undefined => {
  if (typeof data !== 'object' || data === null || !('diaPreviewHeight' in data)) return undefined
  const height = data.diaPreviewHeight
  return typeof height === 'number' && Number.isFinite(height) && height >= 0 ? height : undefined
}

/**
 * The content height, in CSS pixels, that the preview document in `frame` last reported, or
 * `undefined` before its first report. Messages from any other window are ignored.
 */
export function useReportedHeight(frame: RefObject<HTMLIFrameElement | null>): number | undefined {
  const [height, setHeight] = useState<number | undefined>(undefined)
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const source = frame.current?.contentWindow
      if (source === undefined || source === null || event.source !== source) return
      const reported = reportedHeight(event.data)
      if (reported !== undefined) setHeight(reported)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [frame])
  return height
}
