import { localMediaUrl } from '@shared/local-media'
import { cva } from 'class-variance-authority'
import { Effect } from 'effect'
import { useState } from 'react'

const frame = cva(
  'block aspect-video w-full overflow-hidden rounded-md border border-border bg-black has-[video:focus-visible]:ring-[3px] has-[video:focus-visible]:ring-ring/50',
  { variants: { size: { inline: 'my-2 max-w-120', panel: '' } } }
)

const fileNameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/** Props of {@link LocalVideo}. */
export interface LocalVideoProps {
  readonly path: string
  readonly alt?: string
  readonly size: 'inline' | 'panel'
}

/**
 * A player for the video file on the user's disk at the absolute `path`, paused until the user
 * starts it, in a 16:9 box: `inline` is at most 480 px wide, `panel` as wide as its container. `alt`
 * names it to assistive technology; without one the file name does. When the video cannot be
 * loaded, for any reason, it shows "Video no longer at <path>" instead. Every element it draws is
 * phrasing content, so it may sit inside a paragraph.
 */
export function LocalVideo({ path, alt, size }: LocalVideoProps): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  const label = alt !== undefined && alt !== '' ? alt : fileNameOf(path)

  if (failed) {
    return (
      <span className="text-xs text-muted-foreground">
        Video no longer at <code className="font-mono break-all">{path}</code>
      </span>
    )
  }

  return (
    <span className={frame({ size })}>
      {/* biome-ignore lint/a11y/useMediaCaption: an agent's screen recording has no audio and no captions. */}
      <video
        src={localMediaUrl(path)}
        controls
        preload="metadata"
        playsInline
        aria-label={label}
        title={path}
        className="m-0 size-full object-contain"
        onError={(event) => {
          Effect.runSync(
            Effect.logDebug('Local video failed to load', {
              path,
              code: event.currentTarget.error?.code
            })
          )
          setFailed(true)
        }}
      />
    </span>
  )
}
