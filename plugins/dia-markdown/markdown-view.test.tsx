// @vitest-environment jsdom
import { codeBlockFor } from '@dia-plugin/dia-highlight/code-block'
import { HighlightKey } from '@dia-plugin/dia-highlight/highlight'
import { makeInProcessTokenizerClient } from '@dia-plugin/dia-highlight/in-process-client'
import { VideoKey } from '@dia-plugin/dia-video/ui'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Effect, Exit, Scope } from 'effect'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalVideo } from '../dia-video/local-video'
import { Markdown } from './markdown-view'

const provided = vi.hoisted(() => ({
  highlight: undefined as unknown,
  video: undefined as unknown,
  revealed: [] as Array<string>
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  return {
    ...original,
    actions: {
      ...original.actions,
      revealPath: (path: string) => {
        provided.revealed.push(path)
        return Promise.resolve()
      }
    },
    useProvided: (key: unknown) =>
      key === HighlightKey ? provided.highlight : key === VideoKey ? provided.video : undefined
  }
})

const clientScope = Effect.runSync(Scope.make())

afterAll(() => Effect.runPromise(Scope.close(clientScope, Exit.void)))

beforeAll(async () => {
  provided.highlight = {
    CodeBlock: codeBlockFor(
      await Effect.runPromise(makeInProcessTokenizerClient.pipe(Scope.provide(clientScope)))
    )
  }
})

beforeEach(() => {
  provided.video = { Video: LocalVideo }
  provided.revealed.length = 0
})

afterEach(cleanup)

const highlightedTokens = (container: HTMLElement): ReadonlyArray<string> =>
  [...container.querySelectorAll<HTMLElement>('[data-token]')]
    .filter((token) => token.style.getPropertyValue('--shiki-light') !== '')
    .map((token) => token.textContent ?? '')

const lineNumbers = (container: HTMLElement): ReadonlyArray<string | null> =>
  [...container.querySelectorAll('[data-line]')].map((line) => line.getAttribute('data-line'))

describe('Markdown', () => {
  it('highlights a fence in its language and numbers each line', async () => {
    const { container } = render(<Markdown content={'```ts\nconst a = 1\nlet b = 2\n```'} />)

    await waitFor(() =>
      expect(highlightedTokens(container)).toEqual(expect.arrayContaining(['const', 'let']))
    )
    expect(lineNumbers(container)).toEqual(['1', '2'])
  })

  it('highlights a fence whose language is written as an alias', async () => {
    const { container } = render(<Markdown content={'```typescript\nconst a = 1\n```'} />)

    await waitFor(() => expect(highlightedTokens(container)).toContain('const'))
  })

  it('marks the lines named in the fence metadata', () => {
    const { container } = render(<Markdown content={'```ts {2}\nconst a = 1\nlet b = 2\n```'} />)

    expect(container.querySelector('[data-mark="highlighted"]')?.getAttribute('data-line')).toBe(
      '2'
    )
  })

  it('draws a fence as plain code without line numbers while no highlighter is provided', () => {
    const highlight = provided.highlight
    provided.highlight = undefined
    try {
      const { container } = render(<Markdown content={'```ts\nconst a = 1\n```'} />)

      expect(container.querySelector('pre code')?.textContent).toBe('const a = 1')
      expect(container.querySelector('[data-line]')).toBeNull()
    } finally {
      provided.highlight = highlight
    }
  })

  it('draws a pre element from raw HTML that holds no code element as written', () => {
    const { container } = render(<Markdown content={'<pre>plain block</pre>'} />)

    expect(container.querySelector('pre')?.textContent).toBe('plain block')
    expect(container.querySelector('[data-line]')).toBeNull()
  })

  it('keeps the text of elements nested in a code element from raw HTML', () => {
    const { container } = render(<Markdown content={'<pre><code>let <b>x</b> = 1</code></pre>'} />)

    expect(container.querySelector('pre code')?.textContent).toBe('let x = 1')
  })

  it('shows markup inside a code fence as text instead of rendering it', () => {
    const { container } = render(
      <Markdown content={'```html\n<img src=x onerror=alert(1)>\n```'} />
    )

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('code')?.textContent).toBe('<img src=x onerror=alert(1)>')
  })

  it('shows the code accumulated so far in a fence that has not closed', () => {
    const { container } = render(<Markdown content={'Here:\n\n```ts\nconst a'} />)

    expect(container.querySelector('code')?.textContent).toBe('const a')
  })

  it('opens links in a new tab', () => {
    render(<Markdown content="See [the docs](https://example.com)." />)

    const link = screen.getByRole('link', { name: 'the docs' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
  })
})

describe('Markdown images', () => {
  it('shows a load button naming the host instead of requesting a remote image', () => {
    const { container } = render(<Markdown content="![chart](https://example.com/chart.png)" />)

    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'Load image from example.com' })).toBeTruthy()
  })

  it('renders the remote image once the user clicks the load button', () => {
    const { container } = render(<Markdown content="![chart](https://example.com/chart.png)" />)

    fireEvent.click(screen.getByRole('button', { name: 'Load image from example.com' }))

    const image = container.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://example.com/chart.png')
    expect(image?.getAttribute('alt')).toBe('chart')
  })

  it('asks again before loading a different remote image drawn in the same place', () => {
    const { container, rerender } = render(
      <Markdown content="![chart](https://example.com/chart.png)" />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Load image from example.com' }))

    rerender(<Markdown content="![chart](https://other.example/chart.png)" />)

    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'Load image from other.example' })).toBeTruthy()
  })

  it('cancels the enclosing link when the load button inside it is clicked', () => {
    render(
      <Markdown content="[![chart](https://example.com/chart.png)](https://example.com/page)" />
    )

    const followed = fireEvent.click(
      screen.getByRole('button', { name: 'Load image from example.com' })
    )

    expect(followed).toBe(false)
  })

  it.each([
    ['protocol-relative', '//attacker/share/chart.png'],
    ['relative', '../../chart.png'],
    ['hostless', 'https://']
  ])('shows only the alt text for a %s image source', (_kind, source) => {
    const { container } = render(<Markdown content={`![chart](${source})`} />)

    expect(container.querySelector('img, button')).toBeNull()
    expect(container.textContent).toBe('chart')
  })

  it('applies the same policy to a reference-style image', () => {
    const { container } = render(
      <Markdown content={'![chart][c]\n\n[c]: //attacker/share/chart.png'} />
    )

    expect(container.querySelector('img, button')).toBeNull()
    expect(container.textContent).toBe('chart')
  })
})

describe('Markdown local videos', () => {
  it('draws a player for a video image, named by its alt text', () => {
    render(<Markdown content="![login flow](test-results/video.webm)" baseDirectory="C:/repo" />)

    const video = screen.getByLabelText('login flow')

    expect(video.tagName).toBe('VIDEO')
    expect(video.getAttribute('src')).toBe(
      'dia-media://file/?path=C%3A%2Frepo%2Ftest-results%2Fvideo.webm'
    )
  })

  it('draws a player for an mp4 path with spaces written in angle brackets', () => {
    render(<Markdown content="![run](<C:/My Files/run.mp4>)" />)

    expect(screen.getByLabelText('run').getAttribute('src')).toBe(
      'dia-media://file/?path=C%3A%2FMy%20Files%2Frun.mp4'
    )
  })

  it('draws no player for a video on a network share', () => {
    const { container } = render(<Markdown content="![run](//host/share/run.webm)" />)

    expect(container.querySelector('video')).toBeNull()
  })
})

describe('Markdown local videos while no plugin provides a player', () => {
  beforeEach(() => {
    provided.video = undefined
  })

  it('draws a link named by the alt text that opens the file', () => {
    const onOpenFile = vi.fn()
    const { container } = render(
      <Markdown
        content="![login flow](test-results/video.webm)"
        baseDirectory="C:/repo"
        onOpenFile={onOpenFile}
      />
    )

    const link = screen.getByRole('link', { name: 'login flow' })
    fireEvent.click(link)

    expect(container.querySelector('video')).toBeNull()
    expect(link.getAttribute('href')).toBe('file:///C:/repo/test-results/video.webm')
    expect(onOpenFile).toHaveBeenCalledWith('C:/repo/test-results/video.webm', undefined)
  })

  it('names the link by the file and reveals it where Markdown opens no files', () => {
    render(<Markdown content="![](C:/out/run.mp4)" />)

    fireEvent.click(screen.getByRole('link', { name: 'run.mp4' }))

    expect(provided.revealed).toEqual(['C:/out/run.mp4'])
  })
})

describe('Markdown local images', () => {
  const localImageSrc = (content: string, baseDirectory?: string): string | null | undefined => {
    const { container } = render(<Markdown content={content} baseDirectory={baseDirectory} />)
    const image = container.querySelector('button img')
    return image === null ? undefined : image.getAttribute('src')
  }

  it('draws a relative image path from the base directory', () => {
    expect(localImageSrc('![chart](out/chart.png)', 'C:/repo')).toBe(
      'dia-media://file/?path=C%3A%2Frepo%2Fout%2Fchart.png'
    )
  })

  it('draws an absolute image path without a base directory', () => {
    expect(localImageSrc('![chart](D:/shots/chart.png)')).toBe(
      'dia-media://file/?path=D%3A%2Fshots%2Fchart.png'
    )
  })

  it('draws an image path with spaces written in angle brackets', () => {
    expect(localImageSrc('![chart](<C:/My Files/chart.png>)')).toBe(
      'dia-media://file/?path=C%3A%2FMy%20Files%2Fchart.png'
    )
  })

  it('draws a percent-encoded relative path as the file it decodes to', () => {
    expect(localImageSrc('![chart](out/my%20chart.png)', 'C:/repo')).toBe(
      'dia-media://file/?path=C%3A%2Frepo%2Fout%2Fmy%20chart.png'
    )
  })

  it('draws the path of a file URL', () => {
    expect(localImageSrc('![chart](file:///C:/shots/chart.png)')).toBe(
      'dia-media://file/?path=C%3A%2Fshots%2Fchart.png'
    )
  })

  it('names the image after its alt text', () => {
    render(<Markdown content="![revenue chart](C:/shots/chart.png)" />)

    expect(screen.getByRole('button', { name: 'Open revenue chart' })).toBeTruthy()
  })

  it.each([
    ['a non-image file', '![x](C:/secrets.txt)'],
    ['a network share', '![x](//host/share/x.png)'],
    ['a percent-encoded network share', '![x](%5C%5Chost/share/x.png)'],
    ['a file URL on another host', '![x](file://host/share/x.png)']
  ])('shows only the alt text for %s', (_kind, content) => {
    const { container } = render(<Markdown content={content} baseDirectory="C:/repo" />)

    expect(container.querySelector('img, button')).toBeNull()
    expect(container.textContent).toBe('x')
  })
})

describe('Markdown autolinks', () => {
  function links(content: string): Array<[string | null, string | null]> {
    const { container } = render(<Markdown content={content} />)
    return [...container.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent])
  }

  it('links a bare URL', () => {
    expect(links('see https://example.com/docs now')).toEqual([
      ['https://example.com/docs', 'https://example.com/docs']
    ])
  })

  it('opens a bare URL in a new tab', () => {
    render(<Markdown content="see https://example.com" />)

    expect(screen.getByRole('link').getAttribute('target')).toBe('_blank')
  })

  it('links a URL in angle brackets without showing the brackets', () => {
    const { container } = render(<Markdown content="see <https://example.com>" />)

    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
    expect(container.textContent).toBe('see https://example.com')
  })

  it('leaves trailing sentence punctuation out of the link', () => {
    const { container } = render(
      <Markdown content="Read https://example.com/a, then https://example.com/b." />
    )

    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'https://example.com/a',
      'https://example.com/b'
    ])
    expect(container.textContent).toBe('Read https://example.com/a, then https://example.com/b.')
  })

  it('leaves a closing parenthesis out unless the URL opened one', () => {
    expect(
      links('(see https://example.com/a) and https://en.wikipedia.org/wiki/Set_(mathematics)')
    ).toEqual([
      ['https://example.com/a', 'https://example.com/a'],
      [
        'https://en.wikipedia.org/wiki/Set_(mathematics)',
        'https://en.wikipedia.org/wiki/Set_(mathematics)'
      ]
    ])
  })

  it('keeps underscores and asterisks in a URL instead of reading them as emphasis', () => {
    expect(links('https://example.com/a_b_c and https://example.com/*x*/y')).toEqual([
      ['https://example.com/a_b_c', 'https://example.com/a_b_c'],
      ['https://example.com/*x*/y', 'https://example.com/*x*/y']
    ])
  })

  it('does not link a URL inside an explicit link label', () => {
    expect(links('[https://a.example](https://b.example)')).toEqual([
      ['https://b.example', 'https://a.example']
    ])
  })

  it('does not link a URL inside inline code or a code fence', () => {
    expect(links('`https://example.com`\n\n```\nhttps://example.com\n```')).toEqual([])
  })

  it('links a www. address and an email address', () => {
    expect(links('www.example.com or a@example.com')).toEqual([
      ['http://www.example.com', 'www.example.com'],
      ['mailto:a@example.com', 'a@example.com']
    ])
  })

  it('does not link a scheme with no host, or a URL joined to a preceding word', () => {
    expect(links('https:// and xhttps://example.com')).toEqual([])
  })
})

describe('Markdown footnotes', () => {
  const footnoteContent = 'Claim[^1].\n\n[^1]: Source.'

  it('links a footnote reference to the footnote in the same pane', () => {
    const { container } = render(<Markdown content={footnoteContent} />)

    const reference = container.querySelector('a[data-footnote-ref]')
    const target = reference?.getAttribute('href')?.slice(1) ?? ''
    expect(reference?.hasAttribute('target')).toBe(false)
    expect(container.querySelector(`[id="${target}"]`)?.textContent).toContain('Source.')
  })

  it('links a footnote back to its reference in the same pane', () => {
    const { container } = render(<Markdown content={footnoteContent} />)

    const backReference = container.querySelector('a[data-footnote-backref]')
    const target = backReference?.getAttribute('href')?.slice(1) ?? ''
    expect(backReference?.hasAttribute('target')).toBe(false)
    expect(container.querySelector(`[id="${target}"]`)?.hasAttribute('data-footnote-ref')).toBe(
      true
    )
  })
})

describe('Markdown code notation', () => {
  it.each([
    ['++', 'added'],
    ['--', 'removed']
  ])('marks a [!code %s] line and removes the marker', (marker, mark) => {
    const { container } = render(
      <Markdown content={`\`\`\`ts\nconst a = 1\nconst b = 2 // [!code ${marker}]\n\`\`\``} />
    )

    const marked = container.querySelector(`[data-mark="${mark}"]`)
    expect(marked?.getAttribute('data-line')).toBe('2')
    expect(container.querySelector('code')?.textContent).not.toContain('[!code')
  })
})

describe('Markdown inline HTML', () => {
  it('renders a details disclosure with its summary', () => {
    const { container } = render(
      <Markdown content={'<details><summary>More</summary>\n\nHidden body\n\n</details>'} />
    )

    expect(container.querySelector('details summary')?.textContent).toBe('More')
    expect(container.querySelector('details')?.textContent).toContain('Hidden body')
  })

  it('renders a kbd element', () => {
    const { container } = render(<Markdown content="Press <kbd>Ctrl</kbd> to copy." />)

    expect(container.querySelector('kbd')?.textContent).toBe('Ctrl')
  })

  it.each([
    ['a script', '<script>alert(1)</script>', 'script'],
    ['a stylesheet', '<style>p { color: red }</style>', 'style']
  ])('removes %s together with its content', (_kind, content, tag) => {
    const { container } = render(<Markdown content={`before\n\n${content}\n\nafter`} />)

    expect(container.querySelector(tag)).toBeNull()
    expect(container.textContent).not.toMatch(/alert|color/)
  })

  it('removes an event handler attribute', () => {
    const { container } = render(<Markdown content={'<b onclick="alert(1)">bold</b>'} />)

    expect(container.querySelector('b')?.hasAttribute('onclick')).toBe(false)
  })

  it('removes a javascript: link target', () => {
    const { container } = render(<Markdown content={'<a href="javascript:alert(1)">run</a>'} />)

    expect(container.querySelector('a')?.getAttribute('href') ?? '').not.toMatch(/javascript/i)
  })

  it('shows a load button for a remote image written as HTML', () => {
    const { container } = render(
      <Markdown content={'<img src="https://example.com/chart.png" alt="chart">'} />
    )

    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'Load image from example.com' })).toBeTruthy()
  })

  it('draws a local image written as HTML from the base directory', () => {
    const { container } = render(
      <Markdown content={'<img src="out/chart.png" alt="chart">'} baseDirectory="C:/repo" />
    )

    expect(container.querySelector('button img')?.getAttribute('src')).toBe(
      'dia-media://file/?path=C%3A%2Frepo%2Fout%2Fchart.png'
    )
  })

  it('removes a picture source so the image loads only from the host the button names', () => {
    const { container } = render(
      <Markdown
        content={
          '<picture><source srcset="https://other.example/x.png"><img src="https://example.com/x.png" alt="x"></picture>'
        }
      />
    )

    expect(container.querySelector('source, picture')).toBeNull()
    expect(screen.getByRole('button', { name: 'Load image from example.com' })).toBeTruthy()
  })
})

describe('Markdown while streaming', () => {
  it.each([
    ['an empty heading', 'Intro\n\n#', 'h1'],
    ['an empty blockquote', 'Intro\n\n>', 'blockquote']
  ])('does not draw %s at the end', (_kind, content, tag) => {
    const { container } = render(<Markdown content={content} />)

    expect(container.querySelector(tag)).toBeNull()
  })

  it('keeps a heading that has text', () => {
    const { container } = render(<Markdown content={'Intro\n\n# Title'} />)

    expect(container.querySelector('h1')?.textContent).toBe('Title')
  })

  it('drops only the empty item at the end of a list', () => {
    const { container } = render(<Markdown content={'- first\n- '} />)

    expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['first'])
  })
})

describe('Markdown file links', () => {
  const BACKSLASH = String.fromCharCode(92)
  const UNC_PATH = `${BACKSLASH}${BACKSLASH}host${BACKSLASH}share${BACKSLASH}a.ts`

  const renderWithOpener = (content: string, baseDirectory = '/work') => {
    const onOpenFile = vi.fn()
    const view = render(
      <Markdown content={content} baseDirectory={baseDirectory} onOpenFile={onOpenFile} />
    )
    return { ...view, onOpenFile }
  }

  const fileLinks = (container: HTMLElement): ReadonlyArray<HTMLElement> => [
    ...container.querySelectorAll<HTMLElement>('[data-file-link]')
  ]

  it('opens the path and line named in inline code', () => {
    const { container, onOpenFile } = renderWithOpener('See `a/b.ts:42`.')

    const [link] = fileLinks(container)
    fireEvent.click(link)

    expect(onOpenFile).toHaveBeenCalledWith('a/b.ts', 42)
  })

  it('cancels the navigation a file link click would start', () => {
    const { container } = renderWithOpener('See `a/b.ts:42`.')

    const [link] = fileLinks(container)
    const notCancelled = fireEvent.click(link)

    expect(notCancelled).toBe(false)
  })

  it('points the file link at the file URL of the path resolved against the directory', () => {
    const { container } = renderWithOpener('See [the notes](out/my%20notes.md).', 'C:/work')

    const [link] = fileLinks(container)

    expect(link.getAttribute('href')).toBe('file:///C:/work/out/my%20notes.md')
  })

  it('keeps the inline code element inside the file link', () => {
    const { container } = renderWithOpener('See `a/b.ts:42`.')

    expect(fileLinks(container)[0]?.querySelector('code')?.textContent).toBe('a/b.ts:42')
  })

  it.each([
    ['src/main/index.ts', 'src/main/index.ts'],
    ['C:/out/report.md', 'C:/out/report.md']
  ])('links the inline code path %s', (code, path) => {
    const { container, onOpenFile } = renderWithOpener(`\`${code}\``)

    fireEvent.click(fileLinks(container)[0])

    expect(onOpenFile).toHaveBeenCalledWith(path, undefined)
  })

  it.each([
    ['a relative Markdown link', '[r](out/report.md)', 'out/report.md'],
    ['a drive-path Markdown link', '[r](C:/out/report.md)', 'C:/out/report.md'],
    ['a percent-encoded Markdown link', '[r](out/my%20file.md)', 'out/my file.md'],
    ['a file URL Markdown link', '[r](file:///C:/My%20Files/a.ts)', 'C:/My Files/a.ts']
  ])('opens %s', (_case, content, path) => {
    const { container, onOpenFile } = renderWithOpener(content)

    fireEvent.click(fileLinks(container)[0])

    expect(onOpenFile).toHaveBeenCalledWith(path, undefined)
  })

  it('opens the line a Markdown link names with #L', () => {
    const { container, onOpenFile } = renderWithOpener('[r](out/report.md#L7)')

    fireEvent.click(fileLinks(container)[0])

    expect(onOpenFile).toHaveBeenCalledWith('out/report.md', 7)
  })

  it.each([
    ['a command', '`npm run build`'],
    ['a version', '`v1.2.3`'],
    ['a host and path', '`example.com/x`'],
    ['a UNC path', `\`${UNC_PATH}\``],
    ['a URL in inline code', '`https://x.com/a.ts`']
  ])('draws %s as plain inline code', (_case, content) => {
    const { container } = renderWithOpener(content)

    expect([fileLinks(container).length, container.querySelectorAll('code').length]).toEqual([0, 1])
  })

  it('draws a relative path as plain inline code when there is no base directory', () => {
    const { container } = renderWithOpener('`a/b.ts`', '')

    expect(fileLinks(container)).toHaveLength(0)
  })

  it('keeps a link to a web page an external link with no file link inside', () => {
    const { container } = renderWithOpener('[`src/a.ts`](https://x.com)')

    const anchor = container.querySelector('a')
    expect([anchor?.getAttribute('href'), fileLinks(container).length]).toEqual([
      'https://x.com',
      0
    ])
  })

  it('draws no file link inside a reference-style link', () => {
    const { container } = renderWithOpener('[`src/a.ts`][r]\n\n[r]: https://x.com')

    expect([container.querySelectorAll('a').length, fileLinks(container).length]).toEqual([1, 0])
  })

  it('opens the file a data-file-reference attribute in raw HTML names', () => {
    const { container, onOpenFile } = renderWithOpener(
      '<code data-file-reference="src/b.ts">x</code>'
    )

    fireEvent.click(fileLinks(container)[0])

    expect(onOpenFile).toHaveBeenCalledWith('src/b.ts', undefined)
  })

  it('draws no file link without onOpenFile', () => {
    const { container } = render(
      <Markdown content="`a/b.ts` [r](out/report.md)" baseDirectory="/work" />
    )

    expect([
      fileLinks(container).length,
      container.querySelector('a')?.getAttribute('target')
    ]).toEqual([0, '_blank'])
  })
})
