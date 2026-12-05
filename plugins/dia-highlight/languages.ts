const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = { h: 'c' }

/**
 * The language to highlight the file at `path` in: its extension, lowercased and without the dot,
 * which `ShikiHighlighter.ensureLanguage` resolves as a Shiki id or alias, or the Shiki id for an
 * extension that is neither (`h` → `c`). `undefined` for a path with no extension; an extension
 * Shiki does not know draws plain.
 */
export const languageOfPath = (path: string): string | undefined => {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  const extension = name.slice(dot + 1).toLowerCase()
  return EXTENSION_LANGUAGES[extension] ?? extension
}
