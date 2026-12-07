import { Schema } from 'effect'

/** A font family name the user typed: trimmed and not empty. */
export const FontFamily = Schema.Trimmed.pipe(Schema.check(Schema.isNonEmpty()))

/** A font size in CSS px, from 6 to 72. */
export const FontSize = Schema.Finite.check(Schema.isBetween({ minimum: 6, maximum: 72 }))

/** The font saved under Settings › Terminals; a null field leaves that field to the detected font. */
export const TerminalFontSetting = Schema.Struct({
  family: Schema.NullOr(FontFamily),
  size: Schema.NullOr(FontSize)
})
/** The saved terminal font; see {@link TerminalFontSetting}. */
export type TerminalFontSetting = typeof TerminalFontSetting.Type

/** The font found in another terminal's settings, with `size` in CSS px; `source` names that terminal. */
export const DetectedTerminalFont = Schema.Struct({
  source: Schema.Literal('Windows Terminal'),
  ...TerminalFontSetting.fields
})
/** A detected terminal font; see {@link DetectedTerminalFont}. */
export type DetectedTerminalFont = typeof DetectedTerminalFont.Type

/** What the Settings › Terminals page and every terminal read: the saved setting and the detected font, if any. */
export const TerminalFontSettings = Schema.Struct({
  setting: TerminalFontSetting,
  detected: Schema.NullOr(DetectedTerminalFont)
})
/** The terminal font settings; see {@link TerminalFontSettings}. */
export type TerminalFontSettings = typeof TerminalFontSettings.Type

/** The settings while nothing is saved or detected: terminals use the app's monospace font at 12 px. */
export const NO_TERMINAL_FONT_SETTINGS: TerminalFontSettings = {
  setting: { family: null, size: null },
  detected: null
}

/** The font size a terminal uses when neither the setting nor the detected font sets one. */
export const DEFAULT_TERMINAL_FONT_SIZE = 12

/** The xterm.js font options {@link resolveTerminalFont} returns. */
export interface TerminalFont {
  readonly fontFamily: string
  readonly fontSize: number
}

/**
 * The xterm.js `fontFamily` and `fontSize` for `settings`. Each field comes from the setting, then
 * the detected font, then `fallbackFamily` (the app's monospace stack) and 12 px. A chosen family
 * is quoted and placed before `fallbackFamily`, so glyphs the chosen font lacks still render.
 */
export const resolveTerminalFont = (
  { setting, detected }: TerminalFontSettings,
  fallbackFamily: string
): TerminalFont => {
  const family = setting.family ?? detected?.family ?? null
  return {
    fontFamily: family === null ? fallbackFamily : `${JSON.stringify(family)}, ${fallbackFamily}`,
    fontSize: setting.size ?? detected?.size ?? DEFAULT_TERMINAL_FONT_SIZE
  }
}
