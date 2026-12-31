import {
  actions,
  Button,
  isImagePath,
  isVideoPath,
  LocalImage,
  mediaLabel,
  resolveLocalPath,
  useProvided
} from '@dia/renderer-plugin'
import { VideoKey } from '@dia-plugin/dia-video/ui'
import { ImageIcon } from 'lucide-react'
import { useContext, useState } from 'react'
import { defaultUrlTransform, type ExtraProps, type UrlTransform } from 'react-markdown'
import type { Options as SanitizeSchema } from 'rehype-sanitize'
import { FileLink, FileOpenerContext, fileUrlOf } from './file-link'

type ImageProps = React.ComponentProps<'img'> & ExtraProps

function remoteHost(url: string): string | undefined {
  const parsed = URL.parse(url)
  return parsed !== null && ['http:', 'https:'].includes(parsed.protocol) ? parsed.host : undefined
}

/**
 * `url` with its percent-escapes decoded (`out/my%20file.md` gives `out/my file.md`), or `url` as
 * written when it is a `file:` URL, which `resolveLocalPath` decodes itself, or when its escapes
 * are malformed.
 */
export const percentDecoded = (url: string): string => {
  if (/^file:/i.test(url)) return url
  try {
    return decodeURIComponent(url)
  } catch {
    return url
  }
}

const localMediaPath = (directory: string, url: string): string | undefined => {
  const path = resolveLocalPath(directory, percentDecoded(url))
  return path !== undefined && (isImagePath(path) || isVideoPath(path)) ? path : undefined
}

/**
 * Applies dia's image policy to a sanitize schema: returns `schema` with no protocol check on `src`,
 * so a local image path such as `C:/out/chart.png` reaches {@link urlTransformFor}, which decides
 * what an image may load, and without `picture` and `source`, whose `srcset` that transform never
 * sees. Pass the result to `rehype-sanitize`.
 */
export function withImagePolicy(schema: SanitizeSchema): SanitizeSchema {
  const { src: _src, ...protocols } = schema.protocols ?? {}
  return {
    ...schema,
    protocols,
    tagNames: (schema.tagNames ?? []).filter((name) => name !== 'picture' && name !== 'source')
  }
}

/**
 * Returns react-markdown's `urlTransform` for Markdown rendered in `directory`. An image source is
 * kept when it is an absolute `http(s)` URL, becomes an absolute path when it names an image or
 * video file on the user's disk (resolved against `directory` when relative), and is removed otherwise. Every
 * other URL goes through react-markdown's `defaultUrlTransform`.
 */
export const urlTransformFor =
  (directory: string): UrlTransform =>
  (url, key, node) => {
    if (node.tagName !== 'img' || key !== 'src') return defaultUrlTransform(url)
    if (remoteHost(url) !== undefined) return url
    return localMediaPath(directory, url) ?? null
  }

function RemoteImage({
  src,
  host,
  alt,
  title
}: Pick<ImageProps, 'alt' | 'title'> & { src: string; host: string }): React.JSX.Element {
  const [loaded, setLoaded] = useState(false)
  if (loaded) return <img src={src} alt={alt} title={title} />
  return (
    <Button
      variant="outline"
      size="sm"
      title={src}
      onClick={(event) => {
        event.preventDefault()
        setLoaded(true)
      }}
    >
      <ImageIcon data-icon="inline-start" />
      Load image from {host}
    </Button>
  )
}

function MarkdownVideo({ path, alt }: { readonly path: string; readonly alt: string | undefined }) {
  const video = useProvided(VideoKey)
  const { onOpenFile } = useContext(FileOpenerContext)
  if (video !== undefined) return <video.Video path={path} alt={alt} size="inline" />
  const label = mediaLabel(path, alt)
  const href = fileUrlOf(path)
  if (onOpenFile !== undefined) {
    const target = { reference: { path, line: undefined }, href, onOpenFile }
    return <FileLink target={target}>{label}</FileLink>
  }
  return (
    <a
      href={href}
      data-file-link=""
      title={`Reveal ${path} in File Explorer`}
      onClick={(event) => {
        event.preventDefault()
        void actions.revealPath(path)
      }}
    >
      {label}
    </a>
  )
}

/**
 * react-markdown's `img` component for a source {@link urlTransformFor} has already checked: a
 * remote image waits for a click before it loads, a local image file is drawn inline, a local video
 * file is drawn as a player, or as a link to the file while no plugin provides a player, and an image
 * whose source was removed shows its alt text.
 */
export function MarkdownImage({ src, alt, title }: ImageProps): React.JSX.Element {
  if (typeof src !== 'string' || src === '') return <>{alt}</>
  const host = remoteHost(src)
  if (host !== undefined)
    return <RemoteImage key={src} src={src} host={host} alt={alt} title={title} />
  if (isVideoPath(src)) return <MarkdownVideo key={src} path={src} alt={alt} />
  return <LocalImage key={src} path={src} alt={alt} size="inline" />
}
