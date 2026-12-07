import { useAtomValue } from '@effect/atom-react'
import { Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { NO_TERMINAL_FONT_SETTING, type TerminalFontSettings } from '../font'
import type { TerminalFontAtom } from '../terminals-panel'

const NO_FONT_SETTINGS: TerminalFontSettings = { setting: NO_TERMINAL_FONT_SETTING, detected: null }

/**
 * The terminal font settings `fontAtom` holds: undefined while they load, and no setting and no
 * detected font when the call failed.
 */
export const useTerminalFontSettings = (
  fontAtom: TerminalFontAtom
): TerminalFontSettings | undefined => {
  const result = useAtomValue(fontAtom)
  if (AsyncResult.isSuccess(result)) return Option.getOrElse(result.value, () => NO_FONT_SETTINGS)
  return AsyncResult.isFailure(result) ? NO_FONT_SETTINGS : undefined
}
