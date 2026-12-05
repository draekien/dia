// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { Effect, Exit, Scope } from 'effect'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { codeBlockFor } from './code-block'
import type { CodeBlockProps } from './highlight'
import { makeInProcessTokenizerClient } from './in-process-client'

let CodeBlock: React.ComponentType<CodeBlockProps>

const clientScope = Effect.runSync(Scope.make())

afterAll(() => Effect.runPromise(Scope.close(clientScope, Exit.void)))

beforeAll(async () => {
  CodeBlock = codeBlockFor(
    await Effect.runPromise(makeInProcessTokenizerClient.pipe(Scope.provide(clientScope)))
  )
})

afterEach(cleanup)

const keywordToken = async (container: HTMLElement, text: string): Promise<HTMLElement> =>
  waitFor(() => {
    const token = [...container.querySelectorAll<HTMLElement>('[data-token]')].find(
      (candidate) =>
        candidate.textContent === text && candidate.style.getPropertyValue('--shiki-light') !== ''
    )
    if (token === undefined) throw new Error(`no highlighted "${text}" token yet`)
    return token
  })

describe('CodeBlock', () => {
  it('numbers each line from 1', () => {
    const { container } = render(
      <CodeBlock code={'const a = 1\nlet b = 2\nlet c = 3'} language="ts" />
    )

    expect(
      [...container.querySelectorAll('[data-line]')].map((line) => line.getAttribute('data-line'))
    ).toEqual(['1', '2', '3'])
  })

  it('marks each line named in marks', () => {
    const marks = new Map([
      [2, 'highlighted'],
      [3, 'added']
    ] as const)
    const { container } = render(<CodeBlock code={'a\nb\nc'} language="ts" marks={marks} />)

    expect(
      [...container.querySelectorAll('[data-line]')].map((line) => line.getAttribute('data-mark'))
    ).toEqual([null, 'highlighted', 'added'])
  })

  it('draws the code as text before it is highlighted', () => {
    const { container } = render(<CodeBlock code={'const a = 1\nlet b'} language="ts" />)

    expect(container.querySelector('code')?.textContent).toBe('const a = 1\nlet b')
  })

  it('gives a highlighted token both theme colours as variables and no fixed colour', async () => {
    const { container } = render(<CodeBlock code="const a = 1" language="ts" />)

    const token = await keywordToken(container, 'const')

    expect(token.style.getPropertyValue('--shiki-light')).not.toBe('')
    expect(token.style.getPropertyValue('--shiki-dark')).not.toBe('')
    expect(token.style.getPropertyValue('--shiki-light')).not.toBe(
      token.style.getPropertyValue('--shiki-dark')
    )
    expect(token.style.color).toBe('')
  })

  it('highlights a line added after the first render', async () => {
    const { container, rerender } = render(<CodeBlock code="const a = 1" language="ts" />)
    await keywordToken(container, 'const')

    rerender(<CodeBlock code={'const a = 1\nreturn a'} language="ts" />)

    await keywordToken(container, 'return')
    expect(container.querySelector('code')?.textContent).toBe('const a = 1\nreturn a')
  })

  it('keeps the element of a finished line while more code streams in', async () => {
    const { container, rerender } = render(<CodeBlock code={'const a = 1\nlet'} language="ts" />)
    await keywordToken(container, 'const')
    const firstLine = container.querySelector('[data-line="1"]')

    rerender(<CodeBlock code={'const a = 1\nlet b = 2\nreturn b'} language="ts" />)
    await keywordToken(container, 'return')

    expect(container.querySelector('[data-line="1"]')).toBe(firstLine)
  })

  it('highlights the final code when it streams in one character at a time', async () => {
    const code = 'const a = 1\nlet b = 2\nreturn b'
    const { container, rerender } = render(<CodeBlock code="" language="ts" />)

    for (let end = 1; end <= code.length; end++)
      rerender(<CodeBlock code={code.slice(0, end)} language="ts" />)

    await keywordToken(container, 'return')
    expect(container.querySelector('code')?.textContent).toBe(code)
  })

  it('draws each line of code with CRLF line endings without the carriage return', async () => {
    const code = 'const a = 1\r\nlet b = 2\r\nreturn b'
    const { container, rerender } = render(<CodeBlock code={code.slice(0, 13)} language="ts" />)
    await keywordToken(container, 'const')

    rerender(<CodeBlock code={code} language="ts" />)
    await keywordToken(container, 'return')

    expect([...container.querySelectorAll('[data-line]')].map((line) => line.textContent)).toEqual([
      'const a = 1',
      'let b = 2',
      'return b'
    ])
  })
})
