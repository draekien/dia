// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test reads index.css to compare its colour tokens.
import { readFileSync } from 'node:fs'
import { HtmlCaptureRequest } from '@shared/domain/html-capture'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { PREVIEW_TOKENS, previewDocument } from './document'
import { PREVIEW_HTML_MAX } from './input'

const INDEX_CSS = readFileSync(new URL('../../src/renderer/src/index.css', import.meta.url), 'utf8')

const cssBlock = (selector: string): string => {
  const start = INDEX_CSS.indexOf(`\n${selector} {`)
  return INDEX_CSS.slice(start, INDEX_CSS.indexOf('}', start))
}

const cssVariable = (block: string, name: string): string | undefined =>
  new RegExp(`(?<![\\w-])--${name}: ([^;]+);`).exec(block)?.[1]

const PREVIEW_SOURCE_VARIABLE: Readonly<Record<keyof typeof PREVIEW_TOKENS.light, string>> = {
  background: 'background',
  surface: 'card',
  ink: 'foreground',
  'ink-muted': 'muted-foreground',
  border: 'border',
  primary: 'primary',
  'primary-text': 'primary-text',
  'chart-1': 'chart-1',
  'chart-2': 'chart-2',
  'chart-3': 'chart-3',
  'chart-4': 'chart-4',
  'chart-5': 'chart-5'
}

describe('previewDocument', () => {
  it('fits a capture request when the html is the longest an agent may pass', () => {
    const request = {
      html: previewDocument('x'.repeat(PREVIEW_HTML_MAX)),
      width: 720,
      maxHeight: 4000
    }
    expect(Schema.decodeUnknownExit(HtmlCaptureRequest)(request)._tag).toBe('Success')
  })

  it('declares the content security policy before the agent html', () => {
    const agentHtml = '<script>fetch("https://example.com")</script>'
    const document = previewDocument(agentHtml)
    const policy = document.indexOf('http-equiv="Content-Security-Policy"')
    expect(policy).toBeGreaterThan(-1)
    expect(policy).toBeLessThan(document.indexOf(agentHtml))
  })

  it('blocks every network request in the policy', () => {
    const document = previewDocument('')
    expect(document).toContain("default-src 'none'")
    expect(document).toContain("connect-src 'none'")
  })

  it('defines each light and dark token as a --dia- variable', () => {
    const document = previewDocument('')
    expect(document).toContain(`--dia-chart-3: ${PREVIEW_TOKENS.light['chart-3']};`)
    expect(document).toContain(`--dia-chart-3: ${PREVIEW_TOKENS.dark['chart-3']};`)
  })

  it.each(['light', 'dark'] as const)(
    'fixes the %s tokens and colour scheme when given that theme',
    (theme) => {
      const other = theme === 'light' ? 'dark' : 'light'
      const document = previewDocument('', theme)
      expect(document).toContain(`color-scheme: ${theme};`)
      expect(document).toContain(`--dia-ink: ${PREVIEW_TOKENS[theme].ink};`)
      expect(document).not.toContain(`--dia-ink: ${PREVIEW_TOKENS[other].ink};`)
      expect(document).not.toContain('prefers-color-scheme')
    }
  )

  it('switches tokens on prefers-color-scheme when given no theme', () => {
    expect(previewDocument('')).toContain('@media (prefers-color-scheme: dark)')
  })

  it('reports its height to the parent window', () => {
    expect(previewDocument('')).toContain('parent.postMessage({ diaPreviewHeight')
  })
})

describe('PREVIEW_TOKENS', () => {
  it.each([
    ['light', ':root'],
    ['dark', '.dark']
  ] as const)('match the %s values in index.css', (theme, selector) => {
    const block = cssBlock(selector)
    for (const [name, value] of Object.entries(PREVIEW_TOKENS[theme])) {
      const source = PREVIEW_SOURCE_VARIABLE[name as keyof typeof PREVIEW_SOURCE_VARIABLE]
      expect({ name, value: cssVariable(block, source) }).toEqual({ name, value })
    }
  })
})
