import { useSyncExternalStore } from 'react'

const isDark = (): boolean => document.documentElement.classList.contains('dark')

const subscribe = (onChange: () => void): (() => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/**
 * Whether dia currently shows its dark theme, re-rendering the caller when the theme changes. It
 * is the resolved theme, so a `system` preference reads as the OS's current choice.
 */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, isDark)
}
