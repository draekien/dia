import { Data, Effect } from 'effect'
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { type BundledLanguage, bundledLanguages } from 'shiki/langs'

/** The language id that draws code as plain text; it never needs loading. */
export const PLAIN_TEXT = 'text'

/** The Shiki themes dia's light and dark appearances use. */
export const THEMES = { light: 'github-light', dark: 'github-dark' } as const

/** dia's loaded Shiki highlighter. Create it once with {@link createShikiHighlighter}. */
export interface ShikiHighlighter {
  readonly core: HighlighterCore
  /**
   * The language id to tokenize `language` with, after loading it: {@link PLAIN_TEXT} for an absent
   * or unknown id, or when loading fails. It loads the language as a side effect, so a tokenizer can
   * use the returned id at once; concurrent calls for one id share one load.
   */
  readonly ensureLanguage: (language: string | undefined) => Effect.Effect<string>
}

const isBundledLanguage = (language: string): language is BundledLanguage =>
  Object.hasOwn(bundledLanguages, language)

const ensureLanguageIn = (core: HighlighterCore) => {
  const loads = new Map<BundledLanguage, Promise<boolean>>()
  const load = (language: BundledLanguage): Promise<boolean> => {
    const loaded = loads.get(language)
    if (loaded !== undefined) return loaded
    const pending = core.loadLanguage(bundledLanguages[language]).then(
      () => true,
      () => false
    )
    loads.set(language, pending)
    return pending
  }
  return Effect.fnUntraced(function* (language: string | undefined) {
    const id = language?.toLowerCase()
    if (id === undefined || !isBundledLanguage(id)) return PLAIN_TEXT
    const loaded = yield* Effect.promise(() => load(id))
    if (loaded) return id
    yield* Effect.logWarning('A code language failed to load and is drawn as plain text', {
      language: id
    })
    return PLAIN_TEXT
  })
}

/** Shiki could not be loaded; `cause` is the error it threw. */
export class ShikiLoadFailed extends Data.TaggedError('ShikiLoadFailed')<{
  readonly cause: unknown
}> {}

/**
 * Loads Shiki with the JavaScript regular-expression engine (no WebAssembly) and dia's light and dark
 * themes, and no language; {@link ShikiHighlighter.ensureLanguage} loads each language on first use.
 * Run it once and share the result, and call `core.dispose()` once nothing uses it: Shiki does not
 * release a highlighter on garbage collection.
 */
export const createShikiHighlighter: Effect.Effect<ShikiHighlighter, ShikiLoadFailed> =
  Effect.tryPromise({
    try: () =>
      createHighlighterCore({
        engine: createJavaScriptRegexEngine({ forgiving: true }),
        themes: [import('@shikijs/themes/github-light'), import('@shikijs/themes/github-dark')]
      }),
    catch: (cause) => new ShikiLoadFailed({ cause })
  }).pipe(Effect.map((core) => ({ core, ensureLanguage: ensureLanguageIn(core) })))
