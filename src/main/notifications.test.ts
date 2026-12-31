import type { BrowserWindow } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const toasts = vi.hoisted(() => [] as Array<FakeNotification>)

interface FakeNotification {
  readonly options: { readonly title: string; readonly body: string }
  readonly listeners: Map<string, () => void>
  shown: boolean
  closed: boolean
}

vi.mock('electron', () => ({
  Notification: class {
    readonly listeners = new Map<string, () => void>()
    shown = false
    closed = false
    constructor(readonly options: { readonly title: string; readonly body: string }) {
      toasts.push(this)
    }
    on(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }
    show() {
      this.shown = true
    }
    close() {
      this.closed = true
    }
  }
}))

const { isWindowAttended, makeNotifier, watchWindowAttention } = await import('./notifications')

const fakeWindow = (state: { visible: boolean; minimized: boolean; focused: boolean }) => {
  const calls: Array<string> = []
  const window = {
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    isFocused: () => state.focused,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus')
  } as unknown as BrowserWindow
  return { window, calls }
}

const PLUGIN = 'dia-notifications'
const NOTIFICATION = { id: 'first', title: 'brave-otter in dia', body: 'Failed: boom' }

beforeEach(() => {
  toasts.length = 0
})

describe('isWindowAttended', () => {
  it.each([
    [{ visible: true, minimized: false, focused: true }, true],
    [{ visible: false, minimized: false, focused: false }, false],
    [{ visible: true, minimized: true, focused: false }, false],
    [{ visible: true, minimized: false, focused: false }, false]
  ])('is %o -> %s', (state, expected) => {
    expect(isWindowAttended(fakeWindow(state).window)).toBe(expected)
  })
})

describe('watchWindowAttention', () => {
  it('reports only when whether the window is attended changes', () => {
    const state = { visible: true, minimized: false, focused: true }
    const handlers = new Map<string, () => void>()
    const window = {
      ...fakeWindow(state).window,
      on: (event: string, handler: () => void) => handlers.set(event, handler)
    } as unknown as BrowserWindow
    const reports: Array<boolean> = []
    watchWindowAttention(window, (attended) => reports.push(attended))

    handlers.get('focus')?.()
    handlers.get('show')?.()
    state.focused = false
    handlers.get('blur')?.()
    state.minimized = true
    handlers.get('minimize')?.()

    expect(reports).toEqual([true, false])
  })
})

describe('makeNotifier', () => {
  const unfocused = () => fakeWindow({ visible: true, minimized: false, focused: false }).window

  it('shows the notification with its title and body', () => {
    const notify = makeNotifier(unfocused(), () => {})

    notify(PLUGIN, NOTIFICATION)

    expect(toasts.map((toast) => [toast.options, toast.shown])).toEqual([
      [{ title: 'brave-otter in dia', body: 'Failed: boom' }, true]
    ])
  })

  it('restores, shows and focuses a minimised window on click, then reports plugin and id', () => {
    const { window, calls } = fakeWindow({ visible: true, minimized: true, focused: false })
    const clicked: Array<[string, string]> = []
    makeNotifier(window, (plugin, id) => clicked.push([plugin, id]))(PLUGIN, NOTIFICATION)

    toasts[0]?.listeners.get('click')?.()

    expect(calls).toEqual(['restore', 'show', 'focus'])
    expect(clicked).toEqual([[PLUGIN, 'first']])
  })

  it("replaces a plugin's earlier notification with its newer one of the same id", () => {
    const notify = makeNotifier(unfocused(), () => {})

    notify(PLUGIN, NOTIFICATION)
    notify(PLUGIN, { ...NOTIFICATION, body: 'Needs input: Allow Bash ls?' })
    notify(PLUGIN, { ...NOTIFICATION, id: 'second' })

    expect(toasts.map((toast) => toast.closed)).toEqual([true, false, false])
  })

  it('shows two notifications for one id sent by two plugins, each reporting its own', () => {
    const clicked: Array<[string, string]> = []
    const notify = makeNotifier(unfocused(), (plugin, id) => clicked.push([plugin, id]))

    notify(PLUGIN, NOTIFICATION)
    notify('other-plugin', NOTIFICATION)
    const closed = toasts.map((toast) => toast.closed)
    for (const toast of toasts) toast.listeners.get('click')?.()

    expect(closed).toEqual([false, false])
    expect(clicked).toEqual([
      [PLUGIN, 'first'],
      ['other-plugin', 'first']
    ])
  })
})
