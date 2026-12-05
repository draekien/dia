import { describe, expect, it } from 'vitest'
import { languageOfPath } from './languages'

describe('languageOfPath', () => {
  it.each([
    ['F:/Dev/dia/src/index.ts', 'ts'],
    ['C:\repoliba.MJS', 'mjs'],
    ['config.yml', 'yml'],
    ['include/stdio.h', 'c']
  ])('answers the extension Shiki resolves for %s', (path, language) => {
    expect(languageOfPath(path)).toBe(language)
  })

  it.each([['README'], ['F:/repo/.gitignore'], ['src.d/Makefile']])(
    'answers no language for %s, which has no extension',
    (path) => {
      expect(languageOfPath(path)).toBeUndefined()
    }
  )
})
