import type { CapturedConsoleMessage } from '@shared/domain/html-capture'

const MAX_MESSAGES = 20
const MAX_MESSAGE_LENGTH = 2_000

/** One console message as Electron's `console-message` event reports it. */
export interface ConsoleMessageParams {
  readonly level: 'info' | 'warning' | 'error' | 'debug'
  readonly message: string
  readonly lineNumber: number
}

/**
 * Returns `kept` with `params` appended when it is a warning or an error and fewer than 20
 * messages are kept, with its text cut to 2,000 characters; returns `kept` unchanged otherwise.
 */
export const keepConsoleMessage = (
  kept: ReadonlyArray<CapturedConsoleMessage>,
  params: ConsoleMessageParams
): ReadonlyArray<CapturedConsoleMessage> => {
  if (params.level !== 'warning' && params.level !== 'error') return kept
  if (kept.length >= MAX_MESSAGES) return kept
  return [
    ...kept,
    {
      level: params.level,
      message: params.message.slice(0, MAX_MESSAGE_LENGTH),
      line: params.lineNumber
    }
  ]
}

/** The height to capture for a page `contentHeight` tall: at most `maxHeight`, at least 1. */
export const clampCapturedHeight = (contentHeight: number, maxHeight: number): number =>
  Math.max(1, Math.min(contentHeight, maxHeight))
