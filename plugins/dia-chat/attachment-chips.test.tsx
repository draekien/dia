// @vitest-environment jsdom

import { ImageGallery } from '@dia/renderer-plugin'
import { ContentAttachment, PathAttachment } from '@dia-plugin/dia-agent-adapters/session'
import type { PaneMessage } from '@dia-plugin/dia-run-events/chat'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttachmentChip } from './attachment-chips'
import { MessageView } from './pane'

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  Reflect.deleteProperty(globalThis, 'ResizeObserver')
})

const cwd = 'F:/repo'
const image = ContentAttachment.make({ name: 'shot.png', mediaType: 'image/png', data: 'AAA' })

describe('AttachmentChip', () => {
  it('names its remove button after the chip and calls onRemove', () => {
    const onRemove = vi.fn()
    render(
      <AttachmentChip
        draft={{
          _tag: 'Ready',
          key: 'k',
          attachment: PathAttachment.make({ path: 'F:/repo/docs/adr', kind: 'directory' })
        }}
        cwd={cwd}
        onRemove={onRemove}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove docs/adr/' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })

  it('shows why a rejected file is not attached', () => {
    render(
      <AttachmentChip
        draft={{ _tag: 'Rejected', key: 'k', name: 'huge.png', reason: 'Too large, 3.75 MB max' }}
        cwd={cwd}
      />
    )
    expect(screen.getByText('Too large, 3.75 MB max')).toBeTruthy()
  })

  it('marks a path that was missing at send time', () => {
    const { container } = render(
      <AttachmentChip
        draft={{
          _tag: 'Ready',
          key: 'k',
          attachment: PathAttachment.make({ path: 'F:/repo/gone.ts', kind: 'file', missing: true })
        }}
        cwd={cwd}
      />
    )
    expect(screen.getByText('missing')).toBeTruthy()
    expect(container.querySelector('[data-slot=attachment]')?.getAttribute('data-state')).toBe(
      'error'
    )
  })

  it('offers an image preview', () => {
    render(<AttachmentChip draft={{ _tag: 'Ready', key: 'k', attachment: image }} cwd={cwd} />)
    expect(screen.getByRole('button', { name: 'Preview shot.png' })).toBeTruthy()
  })
})

describe('MessageView attachments', () => {
  it('shows a user turn’s attachments read-only under its text', () => {
    render(
      <MessageView
        message={{
          id: 'u1',
          role: 'user',
          parts: [{ type: 'text', content: 'why?' }],
          attachments: [image, PathAttachment.make({ path: 'F:/other/a.ts', kind: 'file' })]
        }}
        cwd={cwd}
      />
    )
    const list = screen.getByRole('list', { name: 'Attachments' })
    expect(list.textContent).toBe('shot.pngF:/other/a.ts')
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  })
})

const userTurn: PaneMessage = {
  id: 'u1',
  role: 'user',
  parts: [{ type: 'text', content: 'what is wrong here?' }],
  attachments: [image]
}

const agentTurn: PaneMessage = {
  id: 'a1',
  role: 'assistant',
  parts: [
    {
      type: 'tool-call',
      toolCallId: 't1',
      name: 'Read',
      state: 'done',
      input: { file_path: 'C:/shots/result.png' },
      output: '',
      imagePaths: ['C:/shots/result.png']
    }
  ]
}

function Thread({ messages }: { readonly messages: ReadonlyArray<PaneMessage> }) {
  return (
    <ImageGallery label="Images in this thread">
      {messages.map((message) => (
        <MessageView key={message.id} message={message} cwd={cwd} />
      ))}
    </ImageGallery>
  )
}

const stripLabels = () =>
  within(screen.getByRole('dialog'))
    .getAllByRole('button', { name: /^Show / })
    .map((thumbnail) => thumbnail.getAttribute('aria-label'))

describe('a thread’s image viewer', () => {
  it('opens on the user’s attached image with the agent’s images in the strip', () => {
    render(<Thread messages={[userTurn, agentTurn]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Preview shot.png' }))

    expect(within(screen.getByRole('dialog')).getByRole('heading').textContent).toBe('shot.png')
    expect(stripLabels()).toHaveLength(2)
  })

  it('names the user as adding an attachment and the agent as adding a tool result image', () => {
    render(<Thread messages={[userTurn, agentTurn]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Open result.png' }))

    expect(stripLabels()).toEqual([
      'Show shot.png, added by You',
      'Show result.png, added by Agent'
    ])
  })

  it('drops an attachment from the strip when its chip leaves the transcript', () => {
    const { rerender } = render(<Thread messages={[userTurn, agentTurn]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open result.png' }))

    rerender(<Thread messages={[agentTurn]} />)

    expect(stripLabels()).toEqual(['Show result.png, added by Agent'])
  })
})
