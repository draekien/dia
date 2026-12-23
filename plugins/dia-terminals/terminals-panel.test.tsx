// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Schema } from 'effect'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TerminalFontSettings } from './font'
import { TerminalInfo } from './terminals'
import { makeTerminalFontAtom, makeTerminalsAtoms, TerminalsPanel } from './terminals-panel'

const xterm = vi.hoisted(() => ({
  terminals: [] as Array<{
    options: {
      fontFamily?: string
      fontSize?: number
      linkHandler?: { activate: (event: MouseEvent, uri: string) => void }
    }
  }>,
  fits: 0,
  selection: false,
  keyHandler: (_event: KeyboardEvent): boolean => true
}))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: { fontFamily?: string; fontSize?: number }
    constructor(options: { fontFamily?: string; fontSize?: number }) {
      this.options = { ...options }
      xterm.terminals.push(this)
    }
    loadAddon() {}
    open() {}
    write() {}
    reset() {}
    dispose() {}
    hasSelection() {
      return xterm.selection
    }
    getSelection() {
      return xterm.selection ? 'selected words' : ''
    }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      xterm.keyHandler = handler
    }
    onData() {
      return { dispose() {} }
    }
    onResize() {
      return { dispose() {} }
    }
  }
}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {
      xterm.fits += 1
    }
  }
}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const RUN = 'run-1'
const encodeInfo = Schema.encodeSync(Schema.toCodecJson(TerminalInfo))
const encodeFont = Schema.encodeSync(Schema.toCodecJson(TerminalFontSettings))

const DETECTED_FISA_CODE: TerminalFontSettings = {
  setting: { family: null, size: null },
  detected: { source: 'Windows Terminal', family: 'Fisa Code', size: 16 }
}

const DEV_SERVER: TerminalInfo = {
  _tag: 'TerminalExited',
  terminalId: 't1',
  runId: RUN,
  title: 'pnpm dev',
  exitCode: 1
}
const SHELL: TerminalInfo = { _tag: 'TerminalRunning', terminalId: 't2', runId: RUN, title: 'pwsh' }

let emitFont: (settings: TerminalFontSettings) => void = () => {}

const installHost = (
  terminals: ReadonlyArray<TerminalInfo>,
  font: TerminalFontSettings | null = DETECTED_FISA_CODE
) => {
  const call = vi.fn(async (_plugin: string, tag: string, _payload: unknown) =>
    tag === 'OpenTerminal'
      ? { _tag: 'Success', value: encodeInfo({ ...SHELL, terminalId: 't3' }) }
      : { _tag: 'Success', value: null }
  )
  const subscribe = (
    _plugin: string,
    tag: string,
    _payload: unknown,
    onValue: (value: unknown) => void
  ) => {
    if (tag === 'FollowTerminals')
      queueMicrotask(() => onValue(terminals.map((info) => encodeInfo(info))))
    if (tag === 'FollowTerminalFont') {
      emitFont = (settings) => onValue(encodeFont(settings))
      if (font !== null) queueMicrotask(() => emitFont(font))
    }
    return () => {}
  }
  Object.assign(window, {
    dia: { plugins: { call, subscribe, onStatusChanged: () => () => {} } }
  })
  return call
}

const sentCalls = (call: ReturnType<typeof installHost>) =>
  call.mock.calls
    .filter(([, tag]) => tag !== 'ResizeTerminal')
    .map(([, tag, payload]) => [tag, payload])

const showPanel = () =>
  render(
    <TerminalsPanel
      runId={RUN}
      terminalsAtoms={makeTerminalsAtoms({ name: 'dia-terminals' })}
      fontAtom={makeTerminalFontAtom({ name: 'dia-terminals' })}
    />
  )

const tab = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title}`) })

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  window.HTMLCanvasElement.prototype.getContext = () => null
})
beforeEach(() => {
  cleanup()
  xterm.terminals.length = 0
  xterm.fits = 0
  xterm.selection = false
  xterm.keyHandler = () => true
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'dia')
})

describe('TerminalsPanel', () => {
  it('opens a shell for the run from the empty state', async () => {
    const call = installHost([])
    showPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'New terminal' }))

    await waitFor(() => expect(sentCalls(call)).toEqual([['OpenTerminal', { runId: RUN }]]))
    expect(screen.getByText('No terminals')).toBeTruthy()
  })

  it('shows one tab per terminal with the newest selected', async () => {
    installHost([DEV_SERVER, SHELL])
    showPanel()

    await screen.findByRole('button', { name: /^pwsh/ })

    expect(tab('pnpm dev').getAttribute('aria-pressed')).toBe('false')
    expect(tab('pwsh').getAttribute('aria-pressed')).toBe('true')
  })

  it('names the exit code of an exited terminal in its tab', async () => {
    installHost([DEV_SERVER, SHELL])
    showPanel()

    await screen.findByRole('button', { name: /^pwsh/ })

    expect(tab('pnpm dev').getAttribute('title')).toBe('pnpm dev, exit code 1')
  })

  it('stops the selected running terminal', async () => {
    const call = installHost([DEV_SERVER, SHELL])
    showPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))

    await waitFor(() =>
      expect(sentCalls(call)).toContainEqual(['StopTerminal', { terminalId: SHELL.terminalId }])
    )
  })

  it('removes an exited terminal once its tab is selected', async () => {
    const call = installHost([DEV_SERVER, SHELL])
    showPanel()
    fireEvent.click(await screen.findByRole('button', { name: /^pnpm dev/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(sentCalls(call)).toContainEqual([
        'RemoveTerminal',
        { terminalId: DEV_SERVER.terminalId }
      ])
    )
    expect(sentCalls(call)).not.toContainEqual(['StopTerminal', { terminalId: SHELL.terminalId }])
  })

  it('draws a new terminal in the detected Windows Terminal font', async () => {
    installHost([SHELL])
    showPanel()

    await waitFor(() => expect(xterm.terminals).toHaveLength(1))

    expect(xterm.terminals[0]?.options.fontFamily?.startsWith('"Fisa Code", ')).toBe(true)
    expect(xterm.terminals[0]?.options.fontSize).toBe(16)
  })

  it("changes an open terminal's font and refits it when the saved setting changes", async () => {
    installHost([SHELL])
    showPanel()
    await waitFor(() => expect(xterm.terminals).toHaveLength(1))
    const fitsBefore = xterm.fits

    emitFont({ ...DETECTED_FISA_CODE, setting: { family: 'Consolas', size: 20 } })

    await waitFor(() => expect(xterm.terminals[0]?.options.fontSize).toBe(20))
    expect(xterm.terminals[0]?.options.fontFamily?.startsWith('"Consolas", ')).toBe(true)
    expect(xterm.terminals).toHaveLength(1)
    expect(xterm.fits).toBeGreaterThan(fitsBefore)
  })

  it('opens a clicked link without asking first', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    installHost([SHELL])
    showPanel()
    await waitFor(() => expect(xterm.terminals).toHaveLength(1))

    xterm.terminals[0]?.options.linkHandler?.activate(
      new MouseEvent('mouseup'),
      'https://github.com/draekien/dia'
    )

    expect(open.mock.calls).toEqual([['https://github.com/draekien/dia']])
    expect(confirm).not.toHaveBeenCalled()
  })

  it.each([
    { gesture: 'a middle click', button: 1, selection: false },
    { gesture: 'a right click', button: 2, selection: false },
    { gesture: 'a drag that selects text', button: 0, selection: true }
  ])('does not open a link on $gesture', async ({ button, selection }) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    installHost([SHELL])
    showPanel()
    await waitFor(() => expect(xterm.terminals).toHaveLength(1))
    xterm.selection = selection

    xterm.terminals[0]?.options.linkHandler?.activate(
      new MouseEvent('mouseup', { button }),
      'https://github.com/draekien/dia'
    )

    expect(open).not.toHaveBeenCalled()
  })

  const pressCtrlC = (at: number, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: 'c',
      ctrlKey: true,
      cancelable: true,
      ...init
    })
    Object.defineProperty(event, 'timeStamp', { value: at })
    return { handledByXterm: xterm.keyHandler(event), prevented: event.defaultPrevented }
  }

  const showTerminal = async () => {
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const call = installHost([SHELL])
    showPanel()
    await waitFor(() => expect(xterm.terminals).toHaveLength(1))
    const interrupts = () => sentCalls(call).filter(([tag]) => tag === 'WriteTerminal')
    return { writeText, interrupts }
  }

  const INTERRUPT = ['WriteTerminal', { terminalId: SHELL.terminalId, data: '\x03' }]

  it('copies the selection on Ctrl+C without interrupting the program', async () => {
    const { writeText, interrupts } = await showTerminal()
    xterm.selection = true

    const outcome = pressCtrlC(1000)

    expect(outcome).toEqual({ handledByXterm: false, prevented: true })
    expect(writeText.mock.calls).toEqual([['selected words']])
    expect(interrupts()).toEqual([])
  })

  it('interrupts the program on a second Ctrl+C within 500 ms', async () => {
    const { writeText, interrupts } = await showTerminal()

    pressCtrlC(1000)
    pressCtrlC(1500)

    await waitFor(() => expect(interrupts()).toEqual([INTERRUPT]))
    expect(writeText).not.toHaveBeenCalled()
  })

  it.each([
    { presses: 'two presses 501 ms apart', second: 1501, init: {} },
    { presses: 'a held key that repeats', second: 1030, init: { repeat: true } }
  ])('does not interrupt on $presses', async ({ second, init }) => {
    const { interrupts } = await showTerminal()

    pressCtrlC(1000)
    pressCtrlC(second, init)

    expect(interrupts()).toEqual([])
  })

  it('needs two new presses to interrupt again', async () => {
    const { interrupts } = await showTerminal()

    pressCtrlC(1000)
    pressCtrlC(1100)
    pressCtrlC(1200)

    await waitFor(() => expect(interrupts()).toEqual([INTERRUPT]))
  })

  it.each([
    { keys: 'Ctrl+Shift+C', init: { shiftKey: true } },
    { keys: 'Ctrl+D', init: { key: 'd' } },
    { keys: 'C alone', init: { ctrlKey: false } }
  ])('leaves $keys to the terminal', async ({ init }) => {
    await showTerminal()

    expect(pressCtrlC(1000, init)).toEqual({ handledByXterm: true, prevented: false })
  })

  it('draws no terminal until the font settings load', async () => {
    installHost([SHELL], null)
    showPanel()

    await screen.findByRole('button', { name: /^pwsh/ })

    expect(xterm.terminals).toHaveLength(0)
  })
})
