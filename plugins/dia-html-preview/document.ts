const LIGHT = {
  background: 'oklch(0.985 0 0)',
  surface: 'oklch(1 0 0)',
  ink: 'oklch(0.145 0 0)',
  'ink-muted': 'oklch(0.49 0.012 286)',
  border: 'oklch(0.925 0.003 286)',
  primary: 'oklch(0.6895 0.181 45.98)',
  'primary-text': 'oklch(0.55 0.18 38)',
  'chart-1': 'oklch(0.52 0.16 265)',
  'chart-2': 'oklch(0.55 0.12 195)',
  'chart-3': 'oklch(0.55 0.14 145)',
  'chart-4': 'oklch(0.62 0.14 85)',
  'chart-5': 'oklch(0.52 0.16 320)'
}

type TokenName = keyof typeof LIGHT

const DARK: Readonly<Record<TokenName, string>> = {
  background: 'oklch(0.141 0.005 285.823)',
  surface: 'oklch(0.21 0.006 285.885)',
  ink: 'oklch(0.985 0 0)',
  'ink-muted': 'oklch(0.705 0.015 286.067)',
  border: 'oklch(1 0 0 / 10%)',
  primary: 'oklch(0.6895 0.181 45.98)',
  'primary-text': 'oklch(0.6895 0.181 45.98)',
  'chart-1': 'oklch(0.62 0.14 265)',
  'chart-2': 'oklch(0.7 0.13 195)',
  'chart-3': 'oklch(0.72 0.15 145)',
  'chart-4': 'oklch(0.75 0.14 85)',
  'chart-5': 'oklch(0.66 0.16 320)'
}

/**
 * dia's colour tokens for the light and dark theme, as `src/renderer/src/index.css` defines them.
 * A preview document exposes each as `--dia-<name>`.
 */
export const PREVIEW_TOKENS = { light: LIGHT, dark: DARK } as const

/** A dia theme a preview document can be fixed to; see {@link previewDocument}. */
export type PreviewTheme = keyof typeof PREVIEW_TOKENS

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  'media-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

const declarations = (tokens: Readonly<Record<TokenName, string>>): string =>
  Object.entries(tokens)
    .map(([name, value]) => `--dia-${name}: ${value};`)
    .join(' ')

const BASE_STYLE = [
  'html { background: var(--dia-background); color: var(--dia-ink); font: 14px/1.43 system-ui, sans-serif; }',
  'body { margin: 12px; }'
]

const SYSTEM_STYLE = [
  `:root { color-scheme: light dark; ${declarations(PREVIEW_TOKENS.light)} }`,
  `@media (prefers-color-scheme: dark) { :root { ${declarations(PREVIEW_TOKENS.dark)} } }`,
  ...BASE_STYLE
].join('\n')

const themeStyle = (theme: PreviewTheme): string =>
  [`:root { color-scheme: ${theme}; ${declarations(PREVIEW_TOKENS[theme])} }`, ...BASE_STYLE].join(
    '\n'
  )

const HEIGHT_REPORTER = `(() => {
  const report = () => parent.postMessage({ diaPreviewHeight: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*')
  addEventListener('load', report)
  new ResizeObserver(report).observe(document.documentElement)
})()`

const head = (style: string): string =>
  [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`,
    '<meta name="referrer" content="no-referrer">',
    `<style>\n${style}\n</style>`,
    `<script>${HEIGHT_REPORTER}</script>`,
    '</head><body>'
  ].join('\n')

const HEADS = {
  system: head(SYSTEM_STYLE),
  light: head(themeStyle('light')),
  dark: head(themeStyle('dark'))
}

/**
 * The complete, sandbox-safe document for an agent's `html`. Pass `theme` to fix the `--dia-*`
 * tokens to dia's light or dark theme, as the inline preview does; omit it for a `captureHtml`
 * request, whose tokens then follow the OS light or dark setting. The document posts
 * `{ diaPreviewHeight }`, its content height in CSS pixels, to its parent when it loads and
 * whenever that height changes.
 */
export const previewDocument = (html: string, theme?: PreviewTheme): string =>
  `${HEADS[theme ?? 'system']}\n${html}\n</body></html>`
