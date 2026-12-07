import { describe, expect, it } from 'vitest'
import { resolveTerminalFont, type TerminalFontSettings } from './font'

const APP_STACK = '"Geist Mono Variable", ui-monospace, monospace'

const settings = (overrides: Partial<TerminalFontSettings>): TerminalFontSettings => ({
  setting: { family: null, size: null },
  detected: null,
  ...overrides
})

describe('resolveTerminalFont', () => {
  it('uses the app stack at 12 px when nothing is saved or detected', () => {
    expect(resolveTerminalFont(settings({}), APP_STACK)).toEqual({
      fontFamily: APP_STACK,
      fontSize: 12
    })
  })

  it('puts the detected family, quoted, before the app stack and uses the detected size', () => {
    const detected = { source: 'Windows Terminal' as const, family: 'Fisa Code', size: 16 }

    expect(resolveTerminalFont(settings({ detected }), APP_STACK)).toEqual({
      fontFamily: `"Fisa Code", ${APP_STACK}`,
      fontSize: 16
    })
  })

  it('takes each saved field over the detected one and leaves an unsaved field to detection', () => {
    const detected = { source: 'Windows Terminal' as const, family: 'Fisa Code', size: 16 }

    const familyOnly = resolveTerminalFont(
      settings({ setting: { family: 'JetBrainsMono Nerd Font', size: null }, detected }),
      APP_STACK
    )
    const sizeOnly = resolveTerminalFont(
      settings({ setting: { family: null, size: 14 }, detected }),
      APP_STACK
    )

    expect(familyOnly).toEqual({
      fontFamily: `"JetBrainsMono Nerd Font", ${APP_STACK}`,
      fontSize: 16
    })
    expect(sizeOnly).toEqual({ fontFamily: `"Fisa Code", ${APP_STACK}`, fontSize: 14 })
  })

  it('uses a saved font when nothing is detected', () => {
    expect(
      resolveTerminalFont(settings({ setting: { family: 'Consolas', size: 13 } }), APP_STACK)
    ).toEqual({ fontFamily: `"Consolas", ${APP_STACK}`, fontSize: 13 })
  })
})
