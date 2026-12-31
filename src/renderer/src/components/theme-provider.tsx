import { DEFAULT_THEME, ThemePreference } from '@shared/domain/theme'
import { Effect, Option, Schema } from 'effect'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { copyStoredSetting } from '../lib/stored-setting'

interface ThemeContextValue {
  readonly theme: ThemePreference
  readonly setTheme: (theme: ThemePreference) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)'
const STORAGE_KEY = 'dia.theme'

const readStoredTheme = (): ThemePreference | null =>
  Option.getOrNull(Schema.decodeUnknownOption(ThemePreference)(localStorage.getItem(STORAGE_KEY)))

function resolveIsDark(theme: ThemePreference): boolean {
  if (theme === 'system') return window.matchMedia(DARK_SCHEME_QUERY).matches
  return theme === 'dark'
}

function toSrgbHex(cssColor: string): string {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (ctx === null) return cssColor
  ctx.fillStyle = cssColor
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  const hex = (n: number): string => n.toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

function readToken(variable: string): string {
  const probe = document.createElement('span')
  probe.style.color = `var(${variable})`
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  return toSrgbHex(value)
}

function pushTitleBarOverlay(): void {
  window.dia.setTitleBarOverlay({
    symbolColor: readToken('--foreground')
  })
}

function toggleDarkClass(theme: ThemePreference): void {
  document.documentElement.classList.toggle('dark', resolveIsDark(theme))
}

function applyTheme(theme: ThemePreference): void {
  toggleDarkClass(theme)
  pushTitleBarOverlay()
}

/**
 * Applies the theme stored in `localStorage` to the document root; does nothing when none is
 * stored. Call it before the app first renders.
 */
export function applyStoredTheme(): void {
  const stored = readStoredTheme()
  if (stored !== null) toggleDarkClass(stored)
}

/**
 * Wraps the app to provide the current colour-theme preference and a setter via
 * {@link useTheme}. The preference is kept in `localStorage` and applied to the document root;
 * while `system` is active it tracks OS colour-scheme changes live. While none is stored there,
 * the document keeps the class `index.html` pre-set until the Host answers with the one stored
 * before, so the theme is applied exactly once rather than flipping through an interim value.
 */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference | null>(readStoredTheme)

  useEffect(() => {
    let cancelled = false
    Effect.runPromise(copyStoredSetting(STORAGE_KEY, 'theme', ThemePreference)).then((stored) => {
      if (!cancelled)
        setThemeState((chosen) => chosen ?? Option.getOrElse(stored, () => DEFAULT_THEME))
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (theme === null) return
    applyTheme(theme)
    if (theme !== 'system') return
    const media = window.matchMedia(DARK_SCHEME_QUERY)
    const onChange = () => applyTheme('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [theme])

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next)
    applyTheme(next)
    localStorage.setItem(STORAGE_KEY, next)
  }, [])

  return (
    <ThemeContext.Provider value={{ theme: theme ?? DEFAULT_THEME, setTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

/**
 * Reads the active {@link ThemePreference} and a setter to change and persist it.
 * Must be called from within a {@link ThemeProvider}; throws otherwise.
 */
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (context === null) throw new Error('useTheme must be used within a ThemeProvider')
  return context
}
