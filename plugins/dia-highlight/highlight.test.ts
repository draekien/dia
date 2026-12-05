import { Effect, Exit, Scope } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { codeBlockFor } from './code-block'
import { HighlightKey } from './highlight'
import { makeHighlightDocument } from './highlight-document'
import { CodeLine } from './highlighted-line'
import { makeInProcessTokenizerClient } from './in-process-client'

const scope = Effect.runSync(Scope.make())
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))

const providedHighlight = async () => {
  const client = await Effect.runPromise(makeInProcessTokenizerClient.pipe(Scope.provide(scope)))
  return {
    CodeBlock: codeBlockFor(client),
    CodeLine,
    openDocument: (path: string) => makeHighlightDocument(client, path)
  }
}

describe('HighlightKey', () => {
  it('accepts the value the dia-highlight renderer provides, whose CodeLine is a memo component', async () => {
    expect(HighlightKey.is(await providedHighlight())).toBe(true)
  })

  it('refuses a value whose CodeLine is not a component', async () => {
    const highlight = { ...(await providedHighlight()), CodeLine: 'CodeLine' }

    expect(HighlightKey.is(highlight)).toBe(false)
  })

  it('refuses a value with no openDocument', async () => {
    const { openDocument: _, ...highlight } = await providedHighlight()

    expect(HighlightKey.is(highlight)).toBe(false)
  })
})
