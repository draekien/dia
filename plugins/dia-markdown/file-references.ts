import { resolveLocalPath } from '@dia/renderer-plugin'

/** A file a reply names: `path` without its line suffix, and the 1-based `line` it names, if any. */
export interface FileReference {
  readonly path: string
  readonly line: number | undefined
}

const POSITION_SUFFIX = /:(\d+)(?::\d+)?$/
const LINE_HASH = /#L(\d+)$/
const EXPLICIT_PATH_START = /^(?:\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])/
const VERSION_ENDING = /\d\.\d[^.]*$/
const FILE_EXTENSION = /\.[A-Za-z0-9_-]+$/
const DOTTED_NUMBER = /^\d+(?:\.\d+)+$/

const GENERIC_TLDS = new Set([
  'com',
  'net',
  'org',
  'io',
  'dev',
  'app',
  'ai',
  'co',
  'edu',
  'gov',
  'mil',
  'info',
  'biz',
  'xyz',
  'me',
  'tv',
  'cc',
  'gg',
  'chat',
  'cloud',
  'site',
  'online',
  'tech',
  'store',
  'link'
])

const COUNTRY_TLDS = new Set([
  'uk',
  'de',
  'fr',
  'nl',
  'se',
  'no',
  'fi',
  'dk',
  'pl',
  'ch',
  'at',
  'be',
  'es',
  'it',
  'pt',
  'eu',
  'us',
  'ca',
  'au',
  'nz',
  'jp',
  'kr',
  'cn',
  'br',
  'ru',
  'mx',
  'ie',
  'cz',
  'tr',
  'sg',
  'hk'
])

const isHostname = (segment: string, hasPosition: boolean): boolean => {
  const lowered = (segment.replace(/^[^@]*@/, '').split(':')[0] ?? '').toLowerCase()
  if (lowered === 'localhost' || DOTTED_NUMBER.test(lowered)) return true
  const labels = lowered.split('.')
  const last = labels.at(-1) ?? ''
  if (labels.length < 2 || lowered.startsWith('.')) return false
  return GENERIC_TLDS.has(last) || (!hasPosition && COUNTRY_TLDS.has(last))
}

const lastSegmentOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? ''

/**
 * True when the text of an inline code span reads as a file path: no whitespace, a `/` or `\`
 * separator, a file extension on its last segment (or a `:<line>` suffix), and not a host name or
 * a version. `src/main/index.ts`, `C:/out/report.md` and `a/b.ts:42` pass; `npm run build`,
 * `v1.2.3`, `example.com/x` and `and/or` do not. Whether the path opens is decided by
 * {@link fileReferenceOf}.
 */
export const isFilePathCode = (text: string): boolean => {
  const trimmed = text.trim()
  if (trimmed === '' || /[\s`]/.test(trimmed)) return false
  const hasPosition = POSITION_SUFFIX.test(trimmed)
  const path = trimmed.replace(POSITION_SUFFIX, '')
  if (!/[\\/]/.test(path) || /[\\/]$/.test(path)) return false
  if (!EXPLICIT_PATH_START.test(path) && isHostname(path.split(/[\\/]/)[0] ?? '', hasPosition))
    return false
  const last = lastSegmentOf(path)
  if (VERSION_ENDING.test(last)) return false
  return hasPosition || FILE_EXTENSION.test(last)
}

const positiveLine = (digits: string | undefined): number | undefined => {
  const line = digits === undefined ? Number.NaN : Number(digits)
  return Number.isSafeInteger(line) && line > 0 ? line : undefined
}

/**
 * The file `reference` names, or `undefined` when it names no file on this machine. `reference` is
 * literal path text: inline code as written, or a Markdown link destination already
 * percent-decoded. A trailing `:<line>`, `:<line>:<column>` or `#L<line>` gives the line (`#L` wins
 * when both are present). `directory` is the absolute directory a relative path resolves against;
 * `''` resolves none. A UNC path, a URL with any scheme but `file:`, and a `file:` URL with a host
 * name no file. The returned `path` is the decoded absolute path for a `file:` URL and the path as
 * written otherwise, so a relative path stays relative.
 */
export const fileReferenceOf = (
  reference: string,
  directory: string
): FileReference | undefined => {
  if (reference === '' || reference.startsWith('#')) return undefined
  const hashLine = LINE_HASH.exec(reference)?.[1]
  const withoutHash = reference.replace(LINE_HASH, '')
  const suffixLine = POSITION_SUFFIX.exec(withoutHash)?.[1]
  const written = withoutHash.replace(POSITION_SUFFIX, '')
  const resolved = resolveLocalPath(directory, written)
  if (resolved === undefined) return undefined
  return {
    path: /^file:/i.test(written) ? resolved : written,
    line: positiveLine(hashLine ?? suffixLine)
  }
}
