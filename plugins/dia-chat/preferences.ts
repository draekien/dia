import { copyStoredSetting } from '@dia/renderer-plugin'
import { SendMode } from '@dia-plugin/dia-agent-adapters/session'
import { Option, Schema } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'

/** The maximum width of the transcript column, one setting for the whole app. */
export const TranscriptWidth = Schema.Literals(['narrow', 'default', 'wide'])
export type TranscriptWidth = typeof TranscriptWidth.Type

const storedSettingAtom = <A extends string>(
  key: string,
  name: string,
  schema: Schema.Codec<A>,
  fallback: A
) => {
  const copiedAtom = Atom.make(copyStoredSetting(key, name, schema)).pipe(Atom.keepAlive)
  const chosenAtom = Atom.make<A | null>(null).pipe(Atom.keepAlive)
  return Atom.writable(
    (get): A =>
      get(chosenAtom) ??
      Option.getOrElse(
        AsyncResult.getOrElse(get(copiedAtom), () => Option.none<A>()),
        () => fallback
      ),
    (ctx, value: A) => {
      localStorage.setItem(key, value)
      ctx.set(chosenAtom, value)
    }
  ).pipe(Atom.keepAlive)
}

/**
 * The default {@link SendMode}: Enter sends in it, Cmd/Ctrl+Enter in the other mode. Reads
 * `'queue'` until the persisted choice loads. Set it to change and persist the default. Read with
 * `useAtomValue(sendModeAtom)`, set with `useAtomSet(sendModeAtom)`.
 */
export const sendModeAtom = storedSettingAtom<SendMode>(
  'dia.sendMode',
  'sendMode',
  SendMode,
  'queue'
)

/**
 * The app-wide maximum width of the transcript column. Reads `'default'` until the persisted
 * choice loads. Set it to change and persist the width.
 */
export const transcriptWidthAtom = storedSettingAtom<TranscriptWidth>(
  'dia.transcriptWidth',
  'transcriptWidth',
  TranscriptWidth,
  'default'
)

/**
 * The mode an Enter key press sends in: `defaultMode` for a plain Enter, and the other mode when
 * Cmd (macOS) or Ctrl (elsewhere) is held.
 */
export const sendModeForEnter = (
  defaultMode: SendMode,
  keys: { readonly metaKey: boolean; readonly ctrlKey: boolean }
): SendMode => {
  if (!keys.metaKey && !keys.ctrlKey) return defaultMode
  return defaultMode === 'queue' ? 'steer' : 'queue'
}
