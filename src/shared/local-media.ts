const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml'
}

const VIDEO_TYPES: Readonly<Record<string, string>> = {
  webm: 'video/webm',
  mp4: 'video/mp4'
}

/** The scheme of a {@link localMediaUrl} URL; main registers and serves it. */
export const LOCAL_MEDIA_SCHEME = 'dia-media'
const HOST = 'file'
const LOCAL_MEDIA_URL = new RegExp(`^${LOCAL_MEDIA_SCHEME}://${HOST}/\\?path=([^&#]*)$`, 'i')

/**
 * The extension of the file name at the end of `path`, lowercased and without the dot, split on `/`
 * or `\`; `''` when the name has no dot or starts with its only dot (`.gitignore`).
 */
export const extensionOf = (path: string): string => {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

const typeIn = (types: Readonly<Record<string, string>>, path: string): string | undefined => {
  const extension = extensionOf(path)
  return Object.hasOwn(types, extension) ? types[extension] : undefined
}

/**
 * True when dia shows the file at `path` as an image: its extension, in any case, is png, jpg,
 * jpeg, gif, webp or svg.
 */
export const isImagePath = (path: string): boolean => typeIn(IMAGE_TYPES, path) !== undefined

/** True when dia plays the file at `path` as a video: its extension, in any case, is webm or mp4. */
export const isVideoPath = (path: string): boolean => typeIn(VIDEO_TYPES, path) !== undefined

/**
 * The MIME type dia serves the file at `path` as, chosen by its extension; `undefined` when
 * {@link isImagePath} and {@link isVideoPath} are both false.
 */
export const mediaMimeType = (path: string): string | undefined =>
  typeIn(IMAGE_TYPES, path) ?? typeIn(VIDEO_TYPES, path)

/**
 * True for a Windows drive path (`C:\x`, `C:/x`) or a POSIX path (`/x`). A UNC path (`\\host\share`,
 * `//host/share`) is not absolute here, so dia never opens a network share from an agent's text.
 */
export const isAbsolutePath = (path: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(path) || /^\/(?![\\/])/.test(path)

const decoded = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text)
  } catch {
    return undefined
  }
}

const filePathOf = (reference: string): string | undefined => {
  const match = /^file:\/\/([^/?#]*)([^?#]*)/i.exec(reference)
  if (match === null) return undefined
  const host = match[1].toLowerCase()
  if (host !== '' && host !== 'localhost') return undefined
  const path = decoded(match[2])
  return path !== undefined && /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path
}

const joined = (directory: string, reference: string): string | undefined =>
  directory === ''
    ? undefined
    : `${directory.replace(/[\\/]+$/, '')}/${reference.replace(/^\.[\\/]/, '')}`

const resolved = (directory: string, reference: string): string | undefined => {
  if (/^file:/i.test(reference)) return filePathOf(reference)
  if (/^[A-Za-z][A-Za-z0-9+.-]+:/.test(reference)) return undefined
  if (/^[\\/]{2}/.test(reference) || isAbsolutePath(reference)) return reference
  return joined(directory, reference)
}

/**
 * The absolute path `reference` names: `reference` itself when absolute; for a `file:` URL, its
 * decoded path (`file:///C:/My%20Files/x.png` gives `C:/My Files/x.png`); otherwise `reference`
 * joined to `directory` with `/`. Returns `undefined` when the result is not an absolute path by
 * {@link isAbsolutePath}, and for a `file:` URL with a host other than empty or `localhost`
 * (`file://host/share/x.png` names a network share).
 */
export const resolveLocalPath = (directory: string, reference: string): string | undefined => {
  const path = resolved(directory, reference)
  return path !== undefined && isAbsolutePath(path) ? path : undefined
}

/**
 * The URL the renderer's `<img>` or `<video>` loads `path` from; {@link localMediaPathOf} is its
 * inverse.
 */
export const localMediaUrl = (path: string): string =>
  `${LOCAL_MEDIA_SCHEME}://${HOST}/?path=${encodeURIComponent(path)}`

/**
 * The absolute image or video path a {@link localMediaUrl} URL names; `undefined` for any other URL.
 */
export const localMediaPathOf = (url: string): string | undefined => {
  const match = LOCAL_MEDIA_URL.exec(url)
  const path = match === null ? undefined : decoded(match[1])
  return path !== undefined && isAbsolutePath(path) && mediaMimeType(path) !== undefined
    ? path
    : undefined
}
