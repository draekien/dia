const TOKEN_NAMES = [
  'background',
  'surface',
  'ink',
  'ink-muted',
  'border',
  'primary',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5'
] as const

type TokenName = (typeof TOKEN_NAMES)[number]

/**
 * dia's colour tokens for the light and dark theme, as `src/renderer/src/index.css` defines them.
 * A preview document exposes each as `--dia-<name>`.
 */
export const PREVIEW_TOKENS: {
  readonly light: Readonly<Record<TokenName, string>>
  readonly dark: Readonly<Record<TokenName, string>>
} = {
  light: {
    background: 'oklch(0.97 0.004 255)',
    surface: 'oklch(0.995 0.001 255)',
    ink: 'oklch(0.25 0.015 255)',
    'ink-muted': 'oklch(0.5 0.02 255)',
    border: 'oklch(0.9 0.006 255)',
    primary: 'oklch(0.52 0.18 265)',
    'chart-1': 'oklch(0.52 0.16 265)',
    'chart-2': 'oklch(0.55 0.12 195)',
    'chart-3': 'oklch(0.55 0.14 145)',
    'chart-4': 'oklch(0.62 0.14 85)',
    'chart-5': 'oklch(0.52 0.16 320)'
  },
  dark: {
    background: 'oklch(0.16 0.008 255)',
    surface: 'oklch(0.21 0.01 255)',
    ink: 'oklch(0.94 0.005 255)',
    'ink-muted': 'oklch(0.64 0.015 255)',
    border: 'oklch(0.32 0.012 255)',
    primary: 'oklch(0.62 0.14 265)',
    'chart-1': 'oklch(0.62 0.14 265)',
    'chart-2': 'oklch(0.7 0.13 195)',
    'chart-3': 'oklch(0.72 0.15 145)',
    'chart-4': 'oklch(0.75 0.14 85)',
    'chart-5': 'oklch(0.66 0.16 320)'
  }
}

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
  TOKEN_NAMES.map((name) => `--dia-${name}: ${tokens[name]};`).join(' ')

const STYLE = [
  `:root { color-scheme: light dark; ${declarations(PREVIEW_TOKENS.light)} }`,
  `@media (prefers-color-scheme: dark) { :root { ${declarations(PREVIEW_TOKENS.dark)} } }`,
  'html { background: var(--dia-background); color: var(--dia-ink); font: 14px/1.43 system-ui, sans-serif; }',
  'body { margin: 12px; }'
].join('\n')

const HEIGHT_REPORTER = `(() => {
  const report = () => parent.postMessage({ diaPreviewHeight: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*')
  addEventListener('load', report)
  new ResizeObserver(report).observe(document.documentElement)
})()`

const HEAD = [
  '<!doctype html><html><head><meta charset="utf-8">',
  `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`,
  '<meta name="referrer" content="no-referrer">',
  `<style>\n${STYLE}\n</style>`,
  `<script>${HEIGHT_REPORTER}</script>`,
  '</head><body>'
].join('\n')

/**
 * The complete, sandbox-safe document for an agent's `html`. Use it as the iframe's `srcDoc` and
 * as the `captureHtml` request's `html`, so the screenshot matches the preview. The document posts
 * `{ diaPreviewHeight }`, its content height in CSS pixels, to its parent when it loads and
 * whenever that height changes.
 */
export const previewDocument = (html: string): string => `${HEAD}\n${html}\n</body></html>`
