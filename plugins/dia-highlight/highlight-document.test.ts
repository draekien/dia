// @vitest-environment jsdom
import { waitFor } from '@testing-library/react'
import { Effect, Exit, Scope } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { HighlightDocument } from './highlight'
import { makeHighlightDocument } from './highlight-document'
import { makeInProcessTokenizerClient } from './in-process-client'
import type { TokenizerClient } from './tokenizer-rpcs'
import type { Line } from './tokens'

const clientScope = Effect.runSync(Scope.make())
let client: TokenizerClient

beforeAll(async () => {
  client = await Effect.runPromise(makeInProcessTokenizerClient.pipe(Scope.provide(clientScope)))
})

afterAll(() => Effect.runPromise(Scope.close(clientScope, Exit.void)))

const textOf = (line: Line): string => line.map((token) => token.content).join('')

const tokensOf = (document: HighlightDocument, index: number): Promise<Line> =>
  waitFor(() => {
    const tokens = document.line(index).tokens
    if (tokens === undefined) throw new Error(`line ${index} has no tokens yet`)
    return tokens
  })

const isColoured = (line: Line): boolean =>
  line.some((token) => Object.keys(token.style).length > 0)

describe('makeHighlightDocument', () => {
  it('makes appended lines readable at once, before they have tokens', () => {
    const document = makeHighlightDocument(client, 'a.ts')

    document.append('const a = 1\nlet b')

    expect(document.lineCount()).toBe(2)
    expect(document.line(0)).toEqual({ text: 'const a = 1', tokens: undefined })
    expect(document.line(1)).toEqual({ text: 'let b', tokens: undefined })
    document.close()
  })

  it('highlights each finished line in the language of the file extension', async () => {
    const document = makeHighlightDocument(client, 'F:/repo/a.ts')

    document.append('const a = 1\n')

    const tokens = await tokensOf(document, 0)
    expect(textOf(tokens)).toBe('const a = 1')
    expect(isColoured(tokens)).toBe(true)
    document.close()
  })

  it('joins a line split across two appends before highlighting it', async () => {
    const document = makeHighlightDocument(client, 'a.ts')

    document.append('const a')
    document.append(' = 1\nlet b')

    expect(document.line(0).text).toBe('const a = 1')
    expect(textOf(await tokensOf(document, 0))).toBe('const a = 1')
    document.close()
  })

  it('highlights the last line only once the document is finished', async () => {
    const document = makeHighlightDocument(client, 'a.ts')
    document.append('const a = 1\nlet b = 2')
    await tokensOf(document, 0)
    expect(document.line(1).tokens).toBeUndefined()

    document.finish()

    expect(textOf(await tokensOf(document, 1))).toBe('let b = 2')
    document.close()
  })

  it('leaves lines that start at or after the limit plain and sends no later text', async () => {
    const appended: Array<string> = []
    const counting: TokenizerClient = {
      ...client,
      AppendDocument: (input, options) => {
        appended.push(input.text)
        return client.AppendDocument(input, options)
      }
    }
    const firstLine = 'const a = 1'.padEnd(40)
    const document = makeHighlightDocument(counting, 'a.ts', { limit: 50 })

    document.append(`${firstLine}\nlet b = 2\nlet c = 3\n`)
    document.append('let d = 4\n')
    document.finish()

    expect(textOf(await tokensOf(document, 1))).toBe('let b = 2')
    expect(document.line(2).tokens).toBeUndefined()
    expect(document.line(3).tokens).toBeUndefined()
    expect(appended).toEqual([`${firstLine}\nlet b = 2\nlet c = 3\n`])
    document.close()
  })

  it('splits CRLF text into lines without the carriage return', () => {
    const document = makeHighlightDocument(client, 'a.ts')

    document.append('a\r\nb\r\n')

    expect([0, 1, 2].map((index) => document.line(index).text)).toEqual(['a', 'b', ''])
    document.close()
  })

  it('notifies a subscriber when tokens arrive', async () => {
    const document = makeHighlightDocument(client, 'a.ts')
    let notified = 0
    document.subscribe(() => {
      notified++
    })
    const before = document.version()

    document.append('const a = 1\n')
    await tokensOf(document, 0)

    await waitFor(() => expect(notified).toBeGreaterThan(0))
    expect(document.version()).not.toBe(before)
    document.close()
  })

  it('ignores appends after it is closed', () => {
    const document = makeHighlightDocument(client, 'a.ts')
    document.append('a\n')

    document.close()
    document.append('b\n')

    expect(document.lineCount()).toBe(2)
  })
})
