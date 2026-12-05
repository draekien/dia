/**
 * Whether dia's window refuses a navigation reported by `will-frame-navigate`: every subframe
 * navigation except to an `about:` URL (`about:srcdoc`, `about:blank`), so an agent's preview
 * iframe cannot load a page from the network. Main-frame navigations are left to `will-navigate`.
 */
export const isRefusedSubframeNavigation = (navigation: {
  readonly isMainFrame: boolean
  readonly url: string
}): boolean => !navigation.isMainFrame && !navigation.url.startsWith('about:')
