// @vitest-environment jsdom
import { Toaster } from '@dia/renderer-plugin'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type LedgerEntry,
  LedgerStateChanged,
  Leftover,
  type LockHolder,
  LockHolderNotEnded,
  LockHolders,
  LockLookupFailed,
  Removed
} from './calls'
import { LockHoldersPanel } from './lock-holders-panel'

const ctx = { name: 'worktrees' }

const ENTRY: LedgerEntry = {
  info: { path: '/trees/clever-lantern', branch: 'dia/clever-lantern', sourceRepo: '/repo' },
  owner: { paneId: 'p', label: 'Fix the parser' },
  state: Leftover.make({ reason: 'EBUSY: resource busy or locked' }),
  updatedAt: 0
}

const NODE: LockHolder = {
  pid: 11188,
  name: 'node.exe',
  startedAt: 1_797_016_788_566,
  holds: ['CurrentFolder'],
  partOfDia: false
}

const DIA: LockHolder = {
  pid: 9020,
  name: 'dia.exe',
  startedAt: 1_797_016_700_000,
  holds: ['OpenFile'],
  partOfDia: true
}

const EXPLORER: LockHolder = {
  pid: 4412,
  name: 'explorer.exe',
  startedAt: 1_797_016_000_000,
  holds: ['CurrentFolder', 'OpenFile'],
  partOfDia: false
}

const encodeHolders = Schema.encodeSync(Schema.toCodecJson(LockHolders))
const encodeChanged = Schema.encodeSync(Schema.toCodecJson(LedgerStateChanged))
const encodeLookupFailed = Schema.encodeSync(Schema.toCodecJson(LockLookupFailed))
const encodeNotEnded = Schema.encodeSync(Schema.toCodecJson(LockHolderNotEnded))
const failure = (error: unknown) => ({
  _tag: 'Failure',
  error: { _tag: 'PluginCallFailed', error }
})
const success = (value: unknown) => ({ _tag: 'Success', value })
const found = (holders: ReadonlyArray<LockHolder>, complete = true) =>
  success(encodeHolders({ holders, complete }))

type Replies = Record<string, Array<unknown>>

const installHost = (replies: Replies) => {
  const call = vi.fn(async (_plugin: string, tag: string, _payload: unknown) => {
    const queue = replies[tag] ?? []
    return queue.length > 1 ? queue.shift() : (queue[0] ?? success(null))
  })
  Object.assign(window, {
    dia: {
      plugins: {
        call,
        subscribe: () => () => {},
        onStatusChanged: () => () => {}
      }
    }
  })
  return call
}

const renderPanel = () => {
  const onClose = vi.fn()
  render(
    <Toaster>
      <LockHoldersPanel ctx={ctx} entry={ENTRY} onClose={onClose} />
    </Toaster>
  )
  return onClose
}

const tagsCalled = (call: ReturnType<typeof installHost>) => call.mock.calls.map(([, tag]) => tag)

const rowOf = (name: string) => screen.getAllByText(name)[0]?.closest('li') as HTMLElement

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('LockHoldersPanel', () => {
  it('lists each holder with its PID and what it holds', async () => {
    installHost({ FindLockHolders: [found([NODE, EXPLORER])] })
    renderPanel()

    await screen.findByText('node.exe')

    expect([
      within(rowOf('node.exe')).getByText('PID 11188').textContent,
      within(rowOf('node.exe')).getByText('Current folder').textContent,
      within(rowOf('explorer.exe')).getByText('Current folder, Has a file open').textContent
    ]).toEqual(['PID 11188', 'Current folder', 'Current folder, Has a file open'])
  })

  it('offers no End process for a holder that is part of dia', async () => {
    installHost({ FindLockHolders: [found([DIA, NODE])] })
    renderPanel()

    await screen.findByText('dia.exe')

    expect({
      dia: within(rowOf('dia.exe')).queryByRole('button', { name: 'End process' }),
      label: within(rowOf('dia.exe')).queryByText('Part of dia') !== null,
      node: within(rowOf('node.exe')).queryByRole('button', { name: 'End process' }) !== null
    }).toEqual({ dia: null, label: true, node: true })
  })

  it('says when no program it can see holds the folder', async () => {
    installHost({ FindLockHolders: [found([])] })
    renderPanel()

    expect(
      await screen.findByText(
        'No program dia can see is using this folder. A program running as administrator may hold it.'
      )
    ).toBeTruthy()
  })

  it('says some programs may be missing when the lookup did not check every file', async () => {
    installHost({ FindLockHolders: [found([NODE], false)] })
    renderPanel()

    expect(await screen.findByText('Some programs may be missing from this list.')).toBeTruthy()
  })

  it('shows why the lookup failed and looks again on request', async () => {
    const call = installHost({
      FindLockHolders: [
        failure(
          encodeLookupFailed(new LockLookupFailed({ reason: 'PowerShell exited with code 1' }))
        ),
        found([NODE])
      ]
    })
    renderPanel()

    expect(await screen.findByText('PowerShell exited with code 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))

    expect(await screen.findByText('node.exe')).toBeTruthy()
    expect(tagsCalled(call)).toEqual(['FindLockHolders', 'FindLockHolders'])
  })

  it('closes when the row is no longer Leftover', async () => {
    installHost({
      FindLockHolders: [
        failure(
          encodeChanged(new LedgerStateChanged({ path: ENTRY.info.path, state: Removed.make({}) }))
        )
      ]
    })
    const onClose = renderPanel()

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('confirms naming the process, ends it, deletes the files again and closes', async () => {
    const call = installHost({ FindLockHolders: [found([NODE])] })
    const onClose = renderPanel()
    await screen.findByText('node.exe')

    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'End process' }))
    const row = rowOf('node.exe')
    expect(row.textContent).toContain('End node.exe (PID 11188)? Unsaved work in it is lost.')
    fireEvent.click(within(row).getByRole('button', { name: 'End process' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(call.mock.calls.map(([, tag, payload]) => [tag, payload])).toEqual([
      ['FindLockHolders', { path: ENTRY.info.path }],
      ['EndLockHolder', { path: ENTRY.info.path, pid: NODE.pid, startedAt: NODE.startedAt }],
      ['DeleteLeftover', { path: ENTRY.info.path }]
    ])
  })

  it('warns that ending explorer.exe closes the taskbar', async () => {
    installHost({ FindLockHolders: [found([EXPLORER])] })
    renderPanel()
    await screen.findByText('explorer.exe')

    fireEvent.click(within(rowOf('explorer.exe')).getByRole('button', { name: 'End process' }))

    expect(rowOf('explorer.exe').textContent).toContain(
      'This closes the taskbar and every File Explorer window. Windows starts it again.'
    )
  })

  it('shows why Windows refused to end a process and looks again', async () => {
    const call = installHost({
      FindLockHolders: [found([NODE])],
      EndLockHolder: [
        failure(
          encodeNotEnded(
            new LockHolderNotEnded({
              pid: NODE.pid,
              reason: 'WindowsRefused',
              detail: 'Access is denied'
            })
          )
        )
      ]
    })
    const onClose = renderPanel()
    await screen.findByText('node.exe')

    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'End process' }))
    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'End process' }))

    expect(await screen.findByText('Windows refused: Access is denied')).toBeTruthy()
    expect([tagsCalled(call), onClose.mock.calls.length]).toEqual([
      ['FindLockHolders', 'EndLockHolder', 'FindLockHolders'],
      0
    ])
  })

  it('confirms inside the row, with no dialog, and Cancel ends nothing', async () => {
    const call = installHost({ FindLockHolders: [found([NODE])] })
    renderPanel()
    await screen.findByText('node.exe')

    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'End process' }))
    const shown = {
      dialogs: screen.queryAllByRole('alertdialog').length + screen.queryAllByRole('dialog').length,
      cancelFocused: document.activeElement?.textContent
    }
    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'Cancel' }))

    expect({
      ...shown,
      confirmGone: !rowOf('node.exe').textContent?.includes('End node.exe (PID 11188)?'),
      tags: tagsCalled(call)
    }).toEqual({
      dialogs: 0,
      cancelFocused: 'Cancel',
      confirmGone: true,
      tags: ['FindLockHolders']
    })
  })

  it('cancels the confirm on Escape', async () => {
    installHost({ FindLockHolders: [found([NODE])] })
    renderPanel()
    await screen.findByText('node.exe')

    fireEvent.click(within(rowOf('node.exe')).getByRole('button', { name: 'End process' }))
    fireEvent.keyDown(within(rowOf('node.exe')).getByRole('button', { name: 'Cancel' }), {
      key: 'Escape'
    })

    expect(within(rowOf('node.exe')).queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it('hides on request without deleting anything', async () => {
    const call = installHost({ FindLockHolders: [found([NODE])] })
    const onClose = renderPanel()
    await screen.findByText('node.exe')

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))

    expect([onClose.mock.calls.length, tagsCalled(call)]).toEqual([1, ['FindLockHolders']])
  })
})
