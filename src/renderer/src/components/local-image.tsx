import { useGalleryImage } from '@renderer/components/image-gallery'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@renderer/components/ui/dialog'
import { localImageUrl } from '@shared/local-image'
import { cva } from 'class-variance-authority'
import { Effect } from 'effect'
import { useState } from 'react'

const frame = cva(
  'block cursor-zoom-in overflow-hidden rounded-md border border-border bg-muted outline-none transition-colors hover:border-foreground/30 focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
  {
    variants: {
      size: {
        thumbnail: 'h-16 w-fit max-w-40 shrink-0',
        inline: 'my-2 w-fit max-w-full',
        panel: 'w-fit max-w-full'
      }
    }
  }
)

const picture = cva('block', {
  variants: {
    size: {
      thumbnail: 'h-16 w-auto max-w-40 object-cover',
      inline: 'h-auto max-h-80 w-auto max-w-[min(100%,480px)] object-contain',
      panel: 'h-auto w-auto max-w-full object-contain'
    }
  }
})

const fileNameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/** Props of {@link LocalImage}. */
export interface LocalImageProps {
  readonly path: string
  readonly alt?: string
  readonly size: 'thumbnail' | 'inline' | 'panel'
}

/**
 * An image file on the user's disk at the absolute `path`. `size` is `thumbnail` (64 px tall),
 * `inline` (at most 480 px wide and 320 px tall) or `panel` (at most the width of its container, at
 * its natural size below that). Inside an `ImageGallery` it joins the gallery and clicking it opens
 * the gallery's viewer on it; elsewhere clicking it opens a dialog titled with `path` that shows the
 * image at fit size. When the image cannot be loaded, for any reason, it shows
 * "Image no longer at <path>" instead, and stays in its gallery.
 */
export function LocalImage({ path, alt, size }: LocalImageProps): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const label = alt !== undefined && alt !== '' ? alt : fileNameOf(path)
  const src = localImageUrl(path)
  const gallery = useGalleryImage({ src, label, title: path })

  if (failed) {
    return (
      <span ref={gallery?.attach} className="text-xs text-muted-foreground">
        Image no longer at <code className="font-mono break-all">{path}</code>
      </span>
    )
  }

  return (
    <>
      <button
        ref={gallery?.attach}
        type="button"
        aria-label={`Open ${label}`}
        title={path}
        className={frame({ size })}
        onClick={gallery?.open ?? (() => setOpen(true))}
      >
        <img
          src={src}
          alt={label}
          loading="lazy"
          decoding="async"
          className={picture({ size })}
          onError={() => {
            Effect.runSync(Effect.logDebug('Local image failed to load', { path }))
            setFailed(true)
          }}
        />
      </button>
      {gallery === undefined && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="flex h-[90vh] flex-col gap-3 sm:max-w-[min(96vw,1400px)]">
            <DialogHeader>
              <DialogTitle className="truncate pr-8 font-mono" title={path}>
                {path}
              </DialogTitle>
            </DialogHeader>
            {open && (
              <img
                src={src}
                alt={label}
                className="min-h-0 w-full flex-1 rounded-md object-contain"
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
