// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test creates the files the handler reveals.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test builds the platform paths it expects the handler to reveal.
import { join } from 'node:path'
import { CHANNEL } from '@shared/ipc/contract'
import type { BrowserWindow } from 'electron'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: Array<unknown>) => unknown>(),
  revealed: [] as Array<string>,
  dialogOptions: [] as Array<{ readonly defaultPath?: string | undefined }>
}))

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: (_owner: unknown, options: { readonly defaultPath?: string | undefined }) => {
      electron.dialogOptions.push(options)
      return Promise.resolve({ canceled: true, filePaths: [] })
    }
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: Array<unknown>) => unknown) => {
      electron.handlers.set(channel, handler)
    }
  },
  shell: {
    showItemInFolder: (path: string) => {
      electron.revealed.push(path)
    }
  }
}))

const { wireChooseDirectory, wireRevealPath } = await import('./window-ipc')

const directory = mkdtempSync(join(tmpdir(), 'dia-reveal-'))
const file = join(directory, 'notes.md')
writeFileSync(file, '# Notes')

afterAll(() => rmSync(directory, { recursive: true, force: true }))

const reveal = (path: unknown): Promise<unknown> => {
  const handler = electron.handlers.get(CHANNEL.revealPath)
  if (handler === undefined) throw new Error('revealPath is not wired')
  return Promise.resolve(handler({}, path))
}

const choose = (channel: string, defaultPath: unknown): Promise<unknown> => {
  const handler = electron.handlers.get(channel)
  if (handler === undefined) throw new Error(`${channel} is not wired`)
  return Promise.resolve(handler({}, defaultPath))
}

beforeEach(() => {
  electron.handlers.clear()
  electron.revealed.length = 0
  electron.dialogOptions.length = 0
  wireRevealPath()
  wireChooseDirectory({} as BrowserWindow)
})

describe('wireChooseDirectory', () => {
  it('opens the folder picker in a start folder that exists', async () => {
    await choose(CHANNEL.chooseDirectory, directory)

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([directory])
  })

  it('opens the folder picker in a start folder written with forward slashes as the platform path', async () => {
    await choose(CHANNEL.chooseDirectory, directory.replaceAll('\\', '/'))

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([directory])
  })

  it('opens the folder picker at the OS default when the start folder does not exist', async () => {
    await choose(CHANNEL.chooseDirectory, join(directory, 'missing'))

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([undefined])
  })

  it('opens the folder picker at the OS default when the start folder is a file', async () => {
    await choose(CHANNEL.chooseDirectory, file)

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([undefined])
  })

  it('opens the folder picker at the OS default when no start folder is sent', async () => {
    await choose(CHANNEL.chooseDirectory, null)

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([undefined])
  })

  it('opens the file picker at the file it is given', async () => {
    await choose(CHANNEL.chooseFile, file)

    expect(electron.dialogOptions.map((options) => options.defaultPath)).toEqual([file])
  })
})

describe('wireRevealPath', () => {
  it('reveals an existing file', async () => {
    await reveal(file)

    expect(electron.revealed).toEqual([file])
  })

  it('reveals an existing directory', async () => {
    await reveal(directory)

    expect(electron.revealed).toEqual([directory])
  })

  it('reveals a path written with forward slashes as the platform path', async () => {
    await reveal(file.replaceAll('\\', '/'))

    expect(electron.revealed).toEqual([file])
  })

  it('reveals nothing for a path that does not exist', async () => {
    await reveal(join(directory, 'missing.md'))

    expect(electron.revealed).toEqual([])
  })

  it('reveals nothing when the renderer sends something other than a string', async () => {
    await reveal(42)

    expect(electron.revealed).toEqual([])
  })
})
