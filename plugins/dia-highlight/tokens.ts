import { Schema } from 'effect'

/**
 * A highlighted token: its text, and the inline style that holds its light and dark colours as
 * `--shiki-light` and `--shiki-dark` (and font variables where a theme sets them). A plain-text token
 * has an empty style.
 */
export const Token = Schema.Struct({
  content: Schema.String,
  style: Schema.Record(Schema.String, Schema.String)
})

/** A highlighted token, decoded. */
export type Token = typeof Token.Type

/** One line of tokens, without its line ending. */
export const Line = Schema.Array(Token)

/** One line of tokens, decoded. */
export type Line = typeof Line.Type

/**
 * Splits `text` into lines on `\n` or `\r\n`, the rule Shiki's tokenizer uses, so a line's text has
 * no line ending. Text that ends in a line ending yields an empty last line. Every part of
 * `dia-highlight` that counts or splits lines uses this rule.
 */
export const splitLines = (text: string): ReadonlyArray<string> => text.split(/\r?\n/)
