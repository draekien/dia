import { describe, expect, it } from 'vitest'
import { fileReferenceOf, isFilePathCode } from './file-references'

const BACKSLASH = String.fromCharCode(92)
const UNC_PATH = `${BACKSLASH}${BACKSLASH}host${BACKSLASH}share${BACKSLASH}a.ts`

describe('isFilePathCode', () => {
  it.each([
    'src/main/index.ts',
    'C:/out/report.md',
    'a/b.ts:42',
    'a/b.ts:42:7',
    './a.ts',
    '../docs/x.md',
    '/home/me/a.ts',
    `src${BACKSLASH}main${BACKSLASH}index.ts`,
    'src/Makefile:12',
    ' src/a.ts '
  ])('reads %j as a file path', (text) => {
    expect(isFilePathCode(text)).toBe(true)
  })

  it.each([
    ['', 'it is empty'],
    ['npm run build', 'it has whitespace'],
    ['v1.2.3', 'it has no separator'],
    ['package.json', 'it has no separator'],
    ['src/', 'it ends with a separator'],
    ['example.com/x', 'its first segment is a generic-TLD host'],
    ['github.io/a.ts', 'its first segment is a generic-TLD host'],
    ['localhost/a.ts', 'its first segment is localhost'],
    ['127.0.0.1/a.ts', 'its first segment is a dotted number'],
    ['127.0.0.1:8080/data.json', 'its first segment is a dotted number with a port'],
    ['example.com:8080/a.js', 'its first segment is a generic-TLD host with a port'],
    ['git@github.com:org/repo.git', 'its first segment is an scp-style user@host'],
    ['news.bbc.uk/a.ts', 'its first segment is a country-TLD host'],
    ['lib/react-18.2.0', 'its last segment ends in a version'],
    ['and/or', 'its last segment has no extension'],
    ['src/a.ts#L42', 'its last segment has no extension']
  ])('does not read %j as a file path because %s', (text) => {
    expect(isFilePathCode(text)).toBe(false)
  })

  it('reads a country-TLD first segment as a folder when a line suffix follows', () => {
    expect(isFilePathCode('my.au/a.ts:3')).toBe(true)
  })

  it('does not apply the host rule to a path that starts with ./', () => {
    expect(isFilePathCode('./example.com/a.ts')).toBe(true)
  })

  it('leaves a UNC path for fileReferenceOf to reject', () => {
    expect(isFilePathCode(UNC_PATH)).toBe(true)
  })
})

describe('fileReferenceOf', () => {
  it('keeps a relative path as written when the directory resolves it', () => {
    expect(fileReferenceOf('src/a.ts', '/work')).toEqual({ path: 'src/a.ts', line: undefined })
  })

  it('names no file for a relative path with no directory', () => {
    expect(fileReferenceOf('src/a.ts', '')).toBeUndefined()
  })

  it('keeps an absolute drive path without a directory', () => {
    expect(fileReferenceOf('C:/out/report.md', '')).toEqual({
      path: 'C:/out/report.md',
      line: undefined
    })
  })

  it('reads the line from a :<line> suffix', () => {
    expect(fileReferenceOf('a/b.ts:42', '/work')).toEqual({ path: 'a/b.ts', line: 42 })
  })

  it('reads the line and ignores the column from a :<line>:<column> suffix', () => {
    expect(fileReferenceOf('a/b.ts:42:7', '/work')).toEqual({ path: 'a/b.ts', line: 42 })
  })

  it('reads the line from a trailing #L<line>', () => {
    expect(fileReferenceOf('a.ts#L4', '/work')).toEqual({ path: 'a.ts', line: 4 })
  })

  it('prefers #L<line> over a :<line> suffix', () => {
    expect(fileReferenceOf('a.ts:9#L4', '/work')).toEqual({ path: 'a.ts', line: 4 })
  })

  it('keeps a # that is not a trailing #L<line> in the path', () => {
    expect(fileReferenceOf('C:/d#1/x.ts', '')).toEqual({ path: 'C:/d#1/x.ts', line: undefined })
  })

  it('drops a line of 0', () => {
    expect(fileReferenceOf('a/b.ts:0', '/work')).toEqual({ path: 'a/b.ts', line: undefined })
  })

  it('passes the decoded absolute path of a file: URL', () => {
    expect(fileReferenceOf('file:///C:/My%20Files/a.ts', '')).toEqual({
      path: 'C:/My Files/a.ts',
      line: undefined
    })
  })

  it('does not percent-decode a path that is not a file: URL', () => {
    expect(fileReferenceOf('src/a%41.ts', '/work')).toEqual({
      path: 'src/a%41.ts',
      line: undefined
    })
  })

  it.each([
    ['a UNC path', UNC_PATH],
    ['a // network path', '//host/a.ts'],
    ['an https URL', 'https://x.com/a.ts'],
    ['a mailto URL', 'mailto:me@x.com'],
    ['a file: URL with a host', 'file://host/share/a.ts'],
    ['a heading anchor', '#usage'],
    ['an empty reference', '']
  ])('names no file for %s', (_case, reference) => {
    expect(fileReferenceOf(reference, '/work')).toBeUndefined()
  })
})
