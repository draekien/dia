import { describe, expect, it } from 'vitest'
import { isRefusedSubframeNavigation } from './subframe-navigation'

describe('isRefusedSubframeNavigation', () => {
  it('refuses a subframe navigating to a web page', () => {
    expect(isRefusedSubframeNavigation({ isMainFrame: false, url: 'https://example.com/' })).toBe(
      true
    )
  })

  it('refuses a subframe navigating to a data URL', () => {
    expect(
      isRefusedSubframeNavigation({ isMainFrame: false, url: 'data:text/html,<p>hi</p>' })
    ).toBe(true)
  })

  it.each(['about:srcdoc', 'about:blank'])('allows a subframe loading %s', (url) => {
    expect(isRefusedSubframeNavigation({ isMainFrame: false, url })).toBe(false)
  })

  it('leaves a main-frame navigation to the window’s own handler', () => {
    expect(isRefusedSubframeNavigation({ isMainFrame: true, url: 'https://example.com/' })).toBe(
      false
    )
  })
})
