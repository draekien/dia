import { describe, expect, it } from 'vitest'
import { fileCount, lineTotals, patchLines } from './changes-panel'

const PATCH = [
  'diff --git a/a.txt b/a.txt',
  'index 5626abf..f719efd 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,2 +1,2 @@',
  ' one',
  '-two',
  '+three',
  ''
].join('\n')

describe('patchLines', () => {
  it('drops the file headers and marks hunk, context, deleted and added lines', () => {
    expect(patchLines(PATCH).map(({ text, kind }) => ({ text, kind }))).toEqual([
      { text: '@@ -1,2 +1,2 @@', kind: 'hunk' },
      { text: ' one', kind: 'context' },
      { text: '-two', kind: 'deleted' },
      { text: '+three', kind: 'added' }
    ])
  })

  it('numbers context and added lines in the new file from the hunk start, and not deleted lines', () => {
    const patch = ['@@ -10,3 +20,3 @@', ' keep', '-old', '+new', ' tail'].join('\n')

    expect(patchLines(patch).map((line) => line.number)).toEqual([undefined, 20, undefined, 21, 22])
  })

  it('restarts the numbering at each hunk', () => {
    const patch = ['@@ -1 +1 @@', '+a', '@@ -50 +50 @@', '+b'].join('\n')

    expect(patchLines(patch).map((line) => line.number)).toEqual([undefined, 1, undefined, 50])
  })

  it('marks a no-newline note without numbering it', () => {
    const patch = ['@@ -1 +1 @@', '+a', '\\ No newline at end of file'].join('\n')

    expect(patchLines(patch).at(-1)).toEqual({
      text: '\\ No newline at end of file',
      kind: 'note'
    })
  })

  it('has no lines for a patch without a hunk, as for a binary file', () => {
    expect(
      patchLines('diff --git a/x.bin b/x.bin\nBinary files a/x.bin and b/x.bin differ\n')
    ).toEqual([])
  })
})

const change = (path: string, added: number, deleted: number, binary = false) => ({
  path,
  status: 'modified' as const,
  added,
  deleted,
  binary
})

describe('fileCount', () => {
  it('names a single file in the singular', () => {
    expect(fileCount(1)).toBe('1 file')
  })

  it('names other counts in the plural', () => {
    expect(fileCount(2)).toBe('2 files')
  })
})

describe('lineTotals', () => {
  it('totals the added and deleted lines of every file', () => {
    expect(lineTotals([change('a.ts', 10, 1), change('b.ts', 4, 2)])).toEqual({
      added: 14,
      deleted: 3
    })
  })

  it('adds no lines for a binary file', () => {
    expect(lineTotals([change('a.ts', 3, 0), change('logo.png', 0, 0, true)])).toEqual({
      added: 3,
      deleted: 0
    })
  })
})
