import { Button } from '@renderer/components/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@renderer/components/ui/dialog'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { cva } from 'class-variance-authority'
import { Effect } from 'effect'
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react'
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'

/** The key that shows the previous image in an open {@link ImageGallery} viewer. */
export const PREVIOUS_IMAGE_HOTKEY = 'ArrowLeft'

/** The key that shows the next image in an open {@link ImageGallery} viewer. */
export const NEXT_IMAGE_HOTKEY = 'ArrowRight'

/**
 * An image as the viewer shows it: `src` loads it and identifies it in the gallery, `label` names
 * it, and `title` is its tooltip, such as a full path.
 */
export interface GalleryImage {
  readonly src: string
  readonly label: string
  readonly title?: string
}

interface Entry extends GalleryImage {
  readonly attribution: string | undefined
}

interface Registration {
  readonly entry: Entry
  readonly element: HTMLElement
}

const byDocumentPosition = (left: Registration, right: Registration): number =>
  left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1

const firstPerSource = (registrations: ReadonlyArray<Registration>): ReadonlyArray<Entry> => {
  const seen = new Set<string>()
  return registrations.flatMap(({ entry }) => {
    if (seen.has(entry.src)) return []
    seen.add(entry.src)
    return [entry]
  })
}

const createGalleryStore = () => {
  const registrations = new Set<Registration>()
  const listeners = new Set<() => void>()
  let requested: string | undefined
  let ordered: ReadonlyArray<Entry> | undefined

  const notify = () => {
    for (const listener of listeners) listener()
  }
  const images = (): ReadonlyArray<Entry> => {
    ordered ??= firstPerSource([...registrations].sort(byDocumentPosition))
    return ordered
  }
  const current = (): Entry | undefined =>
    requested === undefined ? undefined : images().find((entry) => entry.src === requested)

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    register: (entry: Entry, element: HTMLElement) => {
      const registration = { entry, element }
      registrations.add(registration)
      ordered = undefined
      notify()
      return () => {
        registrations.delete(registration)
        ordered = undefined
        notify()
      }
    },
    images,
    current,
    isOpen: () => current() !== undefined,
    requested: () => requested,
    show: (src: string) => {
      if (!images().some((entry) => entry.src === src)) return
      requested = src
      notify()
    },
    close: () => {
      if (requested === undefined) return
      requested = undefined
      notify()
    }
  }
}

type GalleryStore = ReturnType<typeof createGalleryStore>

const GalleryContext = createContext<GalleryStore | undefined>(undefined)

const AttributionContext = createContext<string | undefined>(undefined)

const logViewer = (message: string, entry: GalleryImage) =>
  Effect.runSync(Effect.logDebug(message, { image: entry.title ?? entry.label }))

/** Props of {@link ImageAttribution}. */
export interface ImageAttributionProps {
  readonly label: string
  readonly children: React.ReactNode
}

/**
 * Names who added the images drawn inside it, such as `You` or `Agent`. An enclosing
 * {@link ImageGallery} viewer shows `label` on each such image's thumbnail and in its header. An
 * image with no enclosing attribution shows none.
 */
export function ImageAttribution({ label, children }: ImageAttributionProps): React.JSX.Element {
  return <AttributionContext value={label}>{children}</AttributionContext>
}

/**
 * Joins `image` to the enclosing {@link ImageGallery} for as long as the element that `attach` is
 * attached to stays mounted. Returns `undefined` outside a gallery; the caller then shows the image
 * its own way. Otherwise returns `attach`, a ref callback for the element that represents the image in the
 * document (the one the user clicks, when it can be opened), and `open`, which shows the viewer on
 * `image`. `attach` keeps its identity while `image`'s fields and the enclosing attribution are
 * unchanged; pass a `src` with a stable identity, such as a memoised data URL.
 */
export function useGalleryImage(
  image: GalleryImage
): { attach: React.RefCallback<HTMLElement>; open: () => void } | undefined {
  const store = useContext(GalleryContext)
  const attribution = useContext(AttributionContext)
  const { src, label, title } = image
  const attach = useCallback<React.RefCallback<HTMLElement>>(
    (element) => {
      if (store === undefined || element === null) return
      const unregister = store.register({ src, label, title, attribution }, element)
      return () => {
        unregister()
      }
    },
    [store, src, label, title, attribution]
  )
  const open = useCallback(() => {
    if (store === undefined) return
    logViewer('Image viewer opened', { src, label, title })
    store.show(src)
  }, [store, src, label, title])
  return store === undefined ? undefined : { attach, open }
}

/** Props of {@link ImageGallery}. */
export interface ImageGalleryProps {
  readonly children: React.ReactNode
}

/**
 * A scope whose images share one viewer. Every image drawn inside it through
 * {@link useGalleryImage} joins the gallery in document order, once per `src`, and opening one
 * shows a dialog over all of them: previous and next buttons and the `←` and `→` keys move through
 * them, and a strip of thumbnails marks the one shown. Renders `children` and the viewer, and adds
 * no element around `children`.
 */
export function ImageGallery({ children }: ImageGalleryProps): React.JSX.Element {
  const [store] = useState(createGalleryStore)
  const open = useSyncExternalStore(store.subscribe, store.isOpen)

  useEffect(() => {
    if (store.requested() !== undefined && store.current() === undefined) store.close()
  })

  return (
    <GalleryContext value={store}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) store.close()
        }}
      >
        <DialogContent className="flex h-[90vh] flex-col gap-3 sm:max-w-[min(96vw,1400px)]">
          <Viewer store={store} />
        </DialogContent>
      </Dialog>
    </GalleryContext>
  )
}

function Viewer({ store }: { readonly store: GalleryStore }): React.JSX.Element | null {
  const images = useSyncExternalStore(store.subscribe, store.images)
  const current = useSyncExternalStore(store.subscribe, store.current)
  const [lastShown, setLastShown] = useState(current)
  if (current !== undefined && current !== lastShown) setLastShown(current)
  const showEntry = useCallback(
    (target: Entry | undefined) => {
      if (target === undefined || store.requested() === undefined) return
      logViewer('Image viewer moved', target)
      store.show(target.src)
    },
    [store]
  )
  const entry = current ?? lastShown
  if (entry === undefined) return null

  const index = current === undefined ? -1 : images.indexOf(current)
  const previous = index > 0 ? images[index - 1] : undefined
  const next = index >= 0 ? images[index + 1] : undefined

  return (
    <>
      <DialogHeader className="gap-1 pr-8">
        <DialogTitle className="truncate font-mono" title={entry.title ?? entry.label}>
          {entry.label}
        </DialogTitle>
        <p className="flex gap-3 text-muted-foreground text-xs tabular-nums">
          {entry.attribution !== undefined && <span>Added by {entry.attribution}</span>}
          {index >= 0 && (
            <span>
              {index + 1} of {images.length}
            </span>
          )}
        </p>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 items-center gap-2">
        <StepButton direction="previous" target={previous} onShow={() => showEntry(previous)} />
        <ViewerImage key={entry.src} entry={entry} />
        <StepButton direction="next" target={next} onShow={() => showEntry(next)} />
      </div>
      <ThumbnailStrip images={images} current={current} onShow={showEntry} />
    </>
  )
}

const STEP = {
  previous: { hotkey: PREVIOUS_IMAGE_HOTKEY, label: 'Previous image', Icon: ChevronLeft },
  next: { hotkey: NEXT_IMAGE_HOTKEY, label: 'Next image', Icon: ChevronRight }
} as const

function StepButton({
  direction,
  target,
  onShow
}: {
  readonly direction: keyof typeof STEP
  readonly target: Entry | undefined
  readonly onShow: () => void
}): React.JSX.Element {
  const { hotkey, label, Icon } = STEP[direction]
  const format = useFormatForDisplay()
  useHotkey(hotkey, onShow, { enabled: target !== undefined })
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={label}
      title={`${label} (${format(hotkey)})`}
      disabled={target === undefined}
      onClick={onShow}
    >
      <Icon />
    </Button>
  )
}

function ViewerImage({ entry }: { readonly entry: Entry }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <p className="min-w-0 flex-1 text-center text-muted-foreground text-sm">
        Image no longer at <code className="font-mono break-all">{entry.title ?? entry.label}</code>
      </p>
    )
  }
  return (
    <img
      src={entry.src}
      alt={entry.label}
      className="h-full min-h-0 min-w-0 flex-1 rounded-md object-contain"
      onError={() => {
        logViewer('Image viewer image failed to load', entry)
        setFailed(true)
      }}
    />
  )
}

const thumbnail = cva(
  'flex shrink-0 flex-col items-center gap-1 rounded-md p-1 outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
  {
    variants: {
      current: {
        true: 'ring-2 ring-primary',
        false: ''
      }
    }
  }
)

function ThumbnailStrip({
  images,
  current,
  onShow
}: {
  readonly images: ReadonlyArray<Entry>
  readonly current: Entry | undefined
  readonly onShow: (entry: Entry) => void
}): React.JSX.Element {
  return (
    <ul
      aria-label="Images in this thread"
      className="-mx-2 flex shrink-0 gap-2 overflow-x-auto p-1"
    >
      {images.map((entry) => (
        <StripItem key={entry.src} entry={entry} isCurrent={entry === current} onShow={onShow} />
      ))}
    </ul>
  )
}

const StripItem = memo(function StripItem({
  entry,
  isCurrent,
  onShow
}: {
  readonly entry: Entry
  readonly isCurrent: boolean
  readonly onShow: (entry: Entry) => void
}): React.JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (isCurrent) button.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [isCurrent])
  return (
    <li>
      <button
        ref={button}
        type="button"
        aria-label={
          entry.attribution === undefined
            ? `Show ${entry.label}`
            : `Show ${entry.label}, added by ${entry.attribution}`
        }
        aria-current={isCurrent ? 'true' : undefined}
        title={entry.title ?? entry.label}
        className={thumbnail({ current: isCurrent })}
        onClick={() => onShow(entry)}
      >
        <Thumbnail entry={entry} />
        {entry.attribution !== undefined && (
          <span className="text-muted-foreground text-xs">{entry.attribution}</span>
        )}
      </button>
    </li>
  )
})

function Thumbnail({ entry }: { readonly entry: Entry }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="flex size-14 items-center justify-center rounded-sm bg-muted text-muted-foreground">
        <ImageOff className="size-4" />
      </span>
    )
  }
  return (
    <img
      src={entry.src}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-14 w-auto max-w-28 rounded-sm object-cover"
      onError={() => setFailed(true)}
    />
  )
}
