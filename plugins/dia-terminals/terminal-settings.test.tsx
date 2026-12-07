// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalFontSettings } from './font'
import { TerminalSettingsPage } from './terminal-settings'
import { makeTerminalFontAtom } from './terminals-panel'

const encodeFont = Schema.encodeSync(Schema.toCodecJson(TerminalFontSettings))

const DETECTED_WITH_SAVED_SIZE: TerminalFontSettings = {
  setting: { family: null, size: 14 },
  detected: { source: 'Windows Terminal', family: 'Fisa Code', size: 16 }
}

const installHost = (font: TerminalFontSettings) => {
  const call = vi.fn(async () => ({ _tag: 'Success', value: null }))
  const subscribe = (
    _plugin: string,
    tag: string,
    _payload: unknown,
    onValue: (value: unknown) => void
  ) => {
    if (tag === 'FollowTerminalFont') queueMicrotask(() => onValue(encodeFont(font)))
    return () => {}
  }
  Object.assign(window, {
    dia: { plugins: { call, subscribe, onStatusChanged: () => () => {} } }
  })
  return call
}

const savedSettings = (call: ReturnType<typeof installHost>) =>
  call.mock.calls
    .map((args: ReadonlyArray<unknown>) => args)
    .filter(([, tag]) => tag === 'SetTerminalFont')
    .map(([, , payload]) => payload)

const showPage = () =>
  render(<TerminalSettingsPage fontAtom={makeTerminalFontAtom({ name: 'dia-terminals' })} />)

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('TerminalSettingsPage', () => {
  it('names the font detected from Windows Terminal', async () => {
    installHost(DETECTED_WITH_SAVED_SIZE)
    showPage()

    expect(
      await screen.findByText('Detected from Windows Terminal: Fisa Code, 16 px.')
    ).toBeTruthy()
  })

  it('saves a typed family on blur and keeps the saved size', async () => {
    const call = installHost(DETECTED_WITH_SAVED_SIZE)
    showPage()
    const family = await screen.findByRole('textbox', { name: 'Font family' })

    fireEvent.change(family, { target: { value: '  JetBrainsMono Nerd Font ' } })
    fireEvent.blur(family)

    await waitFor(() =>
      expect(savedSettings(call)).toEqual([
        { setting: { family: 'JetBrainsMono Nerd Font', size: 14 } }
      ])
    )
  })

  it('keeps a just-saved family when the size is saved before the Host echoes it', async () => {
    const call = installHost(DETECTED_WITH_SAVED_SIZE)
    showPage()
    const family = await screen.findByRole('textbox', { name: 'Font family' })
    const size = screen.getByRole('textbox', { name: 'Font size' })

    fireEvent.change(family, { target: { value: 'Cascadia Mono' } })
    fireEvent.blur(family)
    fireEvent.change(size, { target: { value: '18' } })
    fireEvent.blur(size)

    await waitFor(() =>
      expect(savedSettings(call)).toEqual([
        { setting: { family: 'Cascadia Mono', size: 14 } },
        { setting: { family: 'Cascadia Mono', size: 18 } }
      ])
    )
  })

  it('saves null when the size is cleared', async () => {
    const call = installHost(DETECTED_WITH_SAVED_SIZE)
    showPage()
    const size = await screen.findByRole('textbox', { name: 'Font size' })

    fireEvent.change(size, { target: { value: '' } })
    fireEvent.keyDown(size, { key: 'Enter' })

    await waitFor(() =>
      expect(savedSettings(call)).toEqual([{ setting: { family: null, size: null } }])
    )
  })

  it('marks a size outside 6 to 72 invalid and saves nothing', async () => {
    const call = installHost(DETECTED_WITH_SAVED_SIZE)
    showPage()
    const size = await screen.findByRole('textbox', { name: 'Font size' })

    fireEvent.change(size, { target: { value: '200' } })
    fireEvent.blur(size)

    expect(size.getAttribute('aria-invalid')).toBe('true')
    expect(savedSettings(call)).toEqual([])
  })
})
