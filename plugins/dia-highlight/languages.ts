import { extensionOf } from '@shared/local-image'

const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = { h: 'c' }

/**
 * The language to highlight the file at `path` in: its extension, lowercased and without the dot,
 * which `ShikiHighlighter.ensureLanguage` resolves as a Shiki id or alias, or the Shiki id for an
 * extension that is neither (`h` → `c`). `undefined` for a path with no extension; an extension
 * Shiki does not know draws plain.
 */
export const languageOfPath = (path: string): string | undefined => {
  const extension = extensionOf(path)
  if (extension === '') return undefined
  return EXTENSION_LANGUAGES[extension] ?? extension
}
