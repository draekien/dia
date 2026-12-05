import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { CodeTokens, DocumentTokens } from './tokenizer-rpcs'

describe('tokenizer worker answers', () => {
  it('keep a plain token and a coloured token through JSON encoding', () => {
    const tokens: CodeTokens = {
      reset: true,
      covered: 12,
      lines: [
        [
          { content: 'const', style: { '--shiki-light': '#D73A49' } },
          { content: ' a', style: {} }
        ]
      ],
      tail: [{ content: 'x\r', style: {} }]
    }
    const codec = Schema.toCodecJson(CodeTokens)

    expect(
      Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(Schema.encodeSync(codec)(tokens))))
    ).toEqual(tokens)
  })

  it('keep a document answer through JSON encoding', () => {
    const tokens: DocumentTokens = { lines: [[], [{ content: 'b', style: {} }]], lineCount: 2 }
    const codec = Schema.toCodecJson(DocumentTokens)

    expect(
      Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(Schema.encodeSync(codec)(tokens))))
    ).toEqual(tokens)
  })
})
