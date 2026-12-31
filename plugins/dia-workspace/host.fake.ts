// @effect-diagnostics asyncFunction:off -- the fake stands in for the Promise-based window.dia bridge.
import { vi } from 'vitest'

/**
 * Stubs `window.dia.plugins` so each call succeeds with `null`. `selected` lists the pane id of
 * every `SelectTab` call made since, oldest first.
 */
export const stubHost = () => {
  const callWhenServed = vi.fn(async (_plugin: string, _tag: string, _payload: unknown) => ({
    _tag: 'Success',
    value: null
  }))
  Object.assign(window, { dia: { plugins: { callWhenServed } } })
  return {
    callWhenServed,
    selected: () =>
      callWhenServed.mock.calls
        .filter(([, tag]) => tag === 'SelectTab')
        .map(([, , payload]) => (payload as { readonly paneId: string | null }).paneId)
  }
}
