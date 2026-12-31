// @vitest-environment jsdom
import type { Highlight } from '@dia-plugin/dia-highlight/highlight'
import { HighlightKey } from '@dia-plugin/dia-highlight/highlight'
import { MarkdownKey, type MarkdownProps } from '@dia-plugin/dia-markdown/markdown'
import { VideoKey } from '@dia-plugin/dia-video/ui'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Effect, Exit, Schema, Scope } from 'effect'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { codeBlockFor } from '../dia-highlight/code-block'
import { makeHighlightDocument } from '../dia-highlight/highlight-document'
import { CodeLine } from '../dia-highlight/highlighted-line'
import { makeInProcessTokenizerClient } from '../dia-highlight/in-process-client'
import { LocalVideo } from '../dia-video/local-video'
import {
  FileHeader,
  FileIsBinary,
  FileNotFound,
  FilePart,
  FileText,
  FileTooLarge,
  FileUnavailable
} from './calls'
import { FilePanel } from './file-panel'
import { makeShownFiles } from './shown-files'

const PANE = '30000000-0000-4000-8000-000000000001'

const host = vi.hoisted(() => ({
  workspace: undefined as Workspace | undefined,
  highlight: undefined as unknown,
  markdown: undefined as unknown,
  video: undefined as unknown,
  revealed: [] as Array<string>
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  const { useServiceAtom: readServiceAtom } = original
  return {
    ...original,
    useServiceAtom: (
      key: { readonly name: string },
      select: (ui: unknown) => unknown,
      fallback: never
    ) =>
      key.name === 'workspaceUi'
        ? select({ workspace: host.workspace })
        : readServiceAtom(key as never, select as never, fallback),
    useProvided: (key: unknown) =>
      key === MarkdownKey
        ? host.markdown
        : key === HighlightKey
          ? host.highlight
          : key === VideoKey
            ? host.video
            : undefined
  }
})

const encodePart = Schema.encodeSync(Schema.toCodecJson(FilePart))
const encodeError = Schema.encodeSync(Schema.toCodecJson(FileUnavailable))

type Answer =
  | { readonly parts: ReadonlyArray<FilePart> }
  | { readonly error: FileUnavailable }
  | { readonly parts: ReadonlyArray<FilePart>; readonly stopServing: true }

const requested: Array<unknown> = []

const installHost = (answers: Readonly<Record<string, Answer>>) => {
  const subscribe = (
    _plugin: string,
    _tag: string,
    payload: { readonly path: string },
    onValue: (value: unknown) => void,
    onEnd: (end: unknown) => void
  ) => {
    requested.push(payload.path)
    const answer = answers[payload.path]
    queueMicrotask(() => {
      if (answer === undefined) return
      if ('error' in answer) {
        onEnd({
          _tag: 'PluginSubscriptionFailure',
          error: { _tag: 'PluginCallFailed', error: encodeError(answer.error) }
        })
        return
      }
      for (const part of answer.parts) onValue(encodePart(part))
      if ('stopServing' in answer) {
        onEnd({
          _tag: 'PluginSubscriptionFailure',
          error: {
            _tag: 'PluginNotServing',
            plugin: 'dia-files',
            tag: 'ReadFile',
            message: 'stopped'
          }
        })
        return
      }
      onEnd({ _tag: 'PluginSubscriptionDone' })
    })
    return () => {}
  }
  Object.assign(window, {
    dia: {
      plugins: { call: vi.fn(), subscribe, onStatusChanged: () => () => {} },
      revealPath: (path: string) => {
        host.revealed.push(path)
        return Promise.resolve()
      }
    }
  })
}

const workspaceWith = (cwd: string): Workspace => ({
  projects: [
    {
      project: {
        projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
        directory: 'F:/repo',
        directoryKey: 'f:/repo',
        displayName: 'repo',
        isGitRepo: true
      },
      tabs: [
        {
          name: AgentName.make('old-heron'),
          config: {
            paneId: PANE,
            cwd,
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: false
        }
      ]
    }
  ],
  visibleTab: PANE
})

const textFile = (text: string, size = text.length): ReadonlyArray<FilePart> => [
  FileHeader.make({ size, kind: 'text' }),
  FileText.make({ text })
]

const showFile = (path: string, line?: number, cwd = 'F:/repo') => {
  host.workspace = workspaceWith(cwd)
  const shownFiles = makeShownFiles()
  shownFiles.show(PANE, path, line)
  render(<FilePanel paneId={PANE} shownFiles={shownFiles} />)
  return shownFiles
}

const clientScope = Effect.runSync(Scope.make())

beforeAll(async () => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  for (const property of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => 400 })
  const client = await Effect.runPromise(
    makeInProcessTokenizerClient.pipe(Scope.provide(clientScope))
  )
  const highlight: Highlight = {
    CodeBlock: codeBlockFor(client),
    CodeLine,
    openDocument: (path) => makeHighlightDocument(client, path)
  }
  host.highlight = highlight
  const { Markdown } = await import('../dia-markdown/markdown-view')
  host.markdown = (props: MarkdownProps) => <Markdown {...props} />
  host.video = { Video: LocalVideo }
})

afterEach(() => {
  cleanup()
  requested.length = 0
  host.revealed.length = 0
  Reflect.deleteProperty(window, 'dia')
})

afterAll(() => Effect.runPromise(Scope.close(clientScope, Exit.void)))

const lineText = (number: number): string | null | undefined =>
  document.querySelector(`[data-line="${number}"]`)?.textContent

describe('FilePanel', () => {
  it('says no file is open before openFile shows one', () => {
    installHost({})
    host.workspace = workspaceWith('F:/repo')

    render(<FilePanel paneId={PANE} shownFiles={makeShownFiles()} />)

    expect(screen.getByText('No file open.')).toBeTruthy()
  })

  it('reads a relative path joined to the pane directory', async () => {
    installHost({ 'F:/repo/src/a.ts': { parts: textFile('const a = 1\n') } })

    showFile('src/a.ts')

    await waitFor(() => expect(lineText(1)).toBe('const a = 1'))
    expect(requested).toEqual(['F:/repo/src/a.ts'])
  })

  it('cannot open a relative path when the pane has no directory', () => {
    installHost({})

    showFile('src/a.ts', undefined, '')

    expect(screen.getByText('Cannot open src/a.ts')).toBeTruthy()
    expect(requested).toEqual([])
  })

  it('shows the path as given and the size in the header', async () => {
    installHost({ 'F:/repo/src/a.ts': { parts: textFile('x', 4_200) } })

    showFile('src/a.ts')

    expect(await screen.findByText('4.2 KB')).toBeTruthy()
    expect(screen.getByText('src/a.ts').getAttribute('title')).toBe('F:/repo/src/a.ts')
  })

  it.each([
    [new FileNotFound(), 'File no longer at F:/repo/gone.ts'],
    [new FileIsBinary(), 'Binary file, not shown'],
    [new FileTooLarge({ size: 50_000_001 }), 'File is 51 MB; dia shows files up to 50 MB']
  ])('shows why a file cannot be read: %s', async (error, message) => {
    installHost({ 'F:/repo/gone.ts': { error } })

    showFile('F:/repo/gone.ts')

    expect(await screen.findByText(message)).toBeTruthy()
  })

  it('shows an image file as an image loaded from its path', async () => {
    installHost({
      'F:/repo/logo.png': { parts: [FileHeader.make({ size: 2_000, kind: 'image' })] }
    })

    showFile('logo.png')

    const image = await screen.findByRole('img', { name: 'logo.png' })
    expect(image.getAttribute('src')).toBe('dia-media://file/?path=F%3A%2Frepo%2Flogo.png')
  })

  it('plays a video file from its path and shows its size', async () => {
    installHost({
      'F:/repo/run.webm': { parts: [FileHeader.make({ size: 2_000, kind: 'video' })] }
    })

    showFile('run.webm')

    const video = await screen.findByLabelText('run.webm')
    expect(video.getAttribute('src')).toBe('dia-media://file/?path=F%3A%2Frepo%2Frun.webm')
    expect(screen.getByText('2.0 KB')).toBeTruthy()
  })

  it('draws a link that reveals a video file while no plugin provides a player', async () => {
    host.video = undefined
    installHost({
      'F:/repo/run.webm': { parts: [FileHeader.make({ size: 2_000, kind: 'video' })] }
    })
    showFile('run.webm')

    fireEvent.click(await screen.findByRole('button', { name: 'run.webm' }))

    expect(document.querySelector('video')).toBeNull()
    expect(host.revealed).toEqual(['F:/repo/run.webm'])
  })

  it('shows a Markdown file rendered by default', async () => {
    installHost({ 'F:/repo/README.md': { parts: textFile('# Title\n\nBody text.\n') } })

    showFile('README.md')

    expect(await screen.findByRole('heading', { name: 'Title' })).toBeTruthy()
    expect(lineText(1)).toBeUndefined()
  })

  it('shows a Markdown file as highlighted source after choosing Source', async () => {
    installHost({ 'F:/repo/README.md': { parts: textFile('# Title\n\nBody text.\n') } })
    showFile('README.md')
    await screen.findByRole('heading', { name: 'Title' })

    fireEvent.click(screen.getByRole('button', { name: 'Source' }))

    await waitFor(() =>
      expect(document.querySelector('[data-line="1"] [data-token][style]')).not.toBeNull()
    )
    expect(lineText(1)).toBe('# Title')
    expect(screen.queryByRole('heading', { name: 'Title' })).toBeNull()
  })

  it('opens a Markdown file in Source when a line is given', async () => {
    installHost({ 'F:/repo/README.md': { parts: textFile('# Title\n\nBody text.\n') } })

    showFile('README.md', 3)

    await waitFor(() => expect(lineText(3)).toBe('Body text.'))
    expect(screen.getByRole('button', { name: 'Source' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('opens a Markdown file over 1,000,000 bytes in Source with no toggle', async () => {
    installHost({ 'F:/repo/big.md': { parts: textFile('# Title\n', 1_000_001) } })

    showFile('big.md')

    await waitFor(() => expect(lineText(1)).toBe('# Title'))
    expect(screen.queryByRole('button', { name: 'Source' })).toBeNull()
  })

  it('reveals the absolute path of the shown file', async () => {
    installHost({ 'F:/repo/src/a.ts': { parts: textFile('x') } })
    showFile('src/a.ts')

    fireEvent.click(screen.getByRole('button', { name: 'Reveal in File Explorer' }))

    expect(host.revealed).toEqual(['F:/repo/src/a.ts'])
  })

  it('drops the shown lines and says it is loading when the host stops serving', async () => {
    installHost({ 'F:/repo/a.ts': { parts: textFile('const a = 1\n'), stopServing: true } })

    showFile('F:/repo/a.ts')

    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(lineText(1)).toBeUndefined()
  })

  it('reads the new file when openFile shows another', async () => {
    installHost({
      'F:/repo/a.ts': { parts: textFile('const a = 1\n') },
      'F:/repo/b.ts': { parts: textFile('const b = 2\n') }
    })
    const shownFiles = showFile('a.ts')
    await waitFor(() => expect(lineText(1)).toBe('const a = 1'))

    act(() => shownFiles.show(PANE, 'b.ts', undefined))

    await waitFor(() => expect(lineText(1)).toBe('const b = 2'))
  })
})
