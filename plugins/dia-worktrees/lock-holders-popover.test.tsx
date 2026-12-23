// @vitest-environment jsdom
import { Toaster } from '@dia/renderer-plugin'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Duration, Schema } from 'effect'
import { useRef } from 'react'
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
import { CONFIRM_TIMEOUT } from './lock-holders-list'
import { LockHoldersPopover } from './lock-holders-popover'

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

function Harness({
  onClose,
  onDeleteAgain,
  deleting
}: {
  readonly onClose: () => void
  readonly onDeleteAgain: () => void
  readonly deleting: boolean
}) {
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <Toaster>
      <button type="button" ref={anchor}>
        Delete files
      </button>
      <LockHoldersPopover
        ctx={ctx}
        entry={ENTRY}
        anchor={anchor}
        deleting={deleting}
        onDeleteAgain={onDeleteAgain}
        onClose={onClose}
      />
    </Toaster>
  )
}

const renderPopover = (onDeleteAgain: () => void = vi.fn(), deleting = false) => {
  const onClose = vi.fn()
  render(<Harness onClose={onClose} onDeleteAgain={onDeleteAgain} deleting={deleting} />)
  return onClose
}

const tagsCalled = (call: ReturnType<typeof installHost>) => call.mock.calls.map(([, tag]) => tag)

const rowOf = (name: string) => screen.getAllByText(name)[0]?.closest('li') as HTMLElement

const endOf = (name: string) => within(rowOf(name)).getByRole('button', { name: 'End' })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LockHoldersPopover', () => {
  it('lists each holder with its PID and what it holds', async () => {
    installHost({ FindLockHolders: [found([NODE, EXPLORER])] })
    renderPopover()

    await screen.findByText('node.exe')

    expect([
      within(rowOf('node.exe')).getByText('PID 11188').textContent,
      within(rowOf('node.exe')).getByText('Current folder').textContent,
      within(rowOf('explorer.exe')).getByText('Current folder, Has a file open').textContent
    ]).toEqual(['PID 11188', 'Current folder', 'Current folder, Has a file open'])
  })

  it('offers no End for a holder that is part of dia', async () => {
    installHost({ FindLockHolders: [found([DIA, NODE])] })
    renderPopover()

    await screen.findByText('dia.exe')

    expect({
      dia: within(rowOf('dia.exe')).queryByRole('button', { name: 'End' }),
      label: within(rowOf('dia.exe')).queryByText('Part of dia') !== null,
      node: within(rowOf('node.exe')).queryByRole('button', { name: 'End' }) !== null
    }).toEqual({ dia: null, label: true, node: true })
  })

  it('says when no program it can see holds the folder', async () => {
    installHost({ FindLockHolders: [found([])] })
    renderPopover()

    expect(
      await screen.findByText(
        'No program dia can see is using this folder. A program running as administrator may hold it.'
      )
    ).toBeTruthy()
  })

  it('says some programs may be missing when the lookup did not check every file', async () => {
    installHost({ FindLockHolders: [found([NODE], false)] })
    renderPopover()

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
    renderPopover()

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
    const onClose = renderPopover()

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('turns End into Confirm in place, with no dialog and nothing ended yet', async () => {
    const call = installHost({ FindLockHolders: [found([NODE])] })
    renderPopover()
    await screen.findByText('node.exe')

    const button = endOf('node.exe')
    fireEvent.click(button)

    expect({
      text: button.textContent,
      name: button.getAttribute('aria-label'),
      warning: rowOf('node.exe').textContent?.includes('Ending it loses unsaved work in it.'),
      alertDialogs: screen.queryAllByRole('alertdialog').length,
      tags: tagsCalled(call)
    }).toEqual({
      text: 'Confirm',
      name: 'End node.exe (PID 11188)',
      warning: true,
      alertDialogs: 0,
      tags: ['FindLockHolders']
    })
  })

  it('ends the program on Confirm and deletes the files once no program is left', async () => {
    const call = installHost({ FindLockHolders: [found([NODE]), found([])] })
    const onDeleteAgain = vi.fn()
    renderPopover(onDeleteAgain)
    await screen.findByText('node.exe')

    fireEvent.click(endOf('node.exe'))
    fireEvent.click(screen.getByRole('button', { name: 'End node.exe (PID 11188)' }))

    await waitFor(() => expect(onDeleteAgain).toHaveBeenCalledTimes(1))
    expect(call.mock.calls.map(([, tag, payload]) => [tag, payload])).toEqual([
      ['FindLockHolders', { path: ENTRY.info.path }],
      ['EndLockHolder', { path: ENTRY.info.path, pid: NODE.pid, startedAt: NODE.startedAt }],
      ['FindLockHolders', { path: ENTRY.info.path }]
    ])
  })

  it('shows that the files are being deleted instead of the list while deleting', async () => {
    installHost({ FindLockHolders: [found([NODE])] })
    renderPopover(vi.fn(), true)

    expect(await screen.findByText('Deleting the files…')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Programs using this folder' })).toBeNull()
  })

  it('does not delete while another program still holds the folder', async () => {
    const call = installHost({ FindLockHolders: [found([NODE, EXPLORER]), found([EXPLORER])] })
    const onDeleteAgain = vi.fn()
    renderPopover(onDeleteAgain)
    await screen.findByText('node.exe')

    fireEvent.click(endOf('node.exe'))
    fireEvent.click(screen.getByRole('button', { name: 'End node.exe (PID 11188)' }))
    await waitFor(() => expect(screen.queryByText('node.exe')).toBeNull())

    expect([tagsCalled(call), onDeleteAgain.mock.calls.length]).toEqual([
      ['FindLockHolders', 'EndLockHolder', 'FindLockHolders'],
      0
    ])
  })

  it('turns Confirm back into End after the timeout', async () => {
    installHost({ FindLockHolders: [found([NODE])] })
    renderPopover()
    await screen.findByText('node.exe')
    vi.useFakeTimers()

    const button = endOf('node.exe')
    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(Duration.toMillis(CONFIRM_TIMEOUT))
    })

    expect(button.textContent).toBe('End')
  })

  it('turns Confirm back into End when it loses focus', async () => {
    installHost({ FindLockHolders: [found([NODE])] })
    renderPopover()
    await screen.findByText('node.exe')

    const button = endOf('node.exe')
    fireEvent.click(button)
    fireEvent.blur(button)

    expect(button.textContent).toBe('End')
  })

  it('turns Confirm back into End on the first Escape and closes on the second', async () => {
    installHost({ FindLockHolders: [found([NODE])] })
    const onClose = renderPopover()
    await screen.findByText('node.exe')

    const button = endOf('node.exe')
    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Escape' })
    const afterFirst = [button.textContent, onClose.mock.calls.length]
    fireEvent.keyDown(button, { key: 'Escape' })

    expect([afterFirst, onClose.mock.calls.length]).toEqual([['End', 0], 1])
  })

  it('warns that ending explorer.exe closes the taskbar', async () => {
    installHost({ FindLockHolders: [found([EXPLORER])] })
    renderPopover()
    await screen.findByText('explorer.exe')

    fireEvent.click(endOf('explorer.exe'))

    expect(rowOf('explorer.exe').textContent).toContain(
      'Ending it closes the taskbar and every File Explorer window. Windows starts it again.'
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
    const onClose = renderPopover()
    await screen.findByText('node.exe')

    fireEvent.click(endOf('node.exe'))
    fireEvent.click(screen.getByRole('button', { name: 'End node.exe (PID 11188)' }))

    expect(await screen.findByText('Windows refused: Access is denied')).toBeTruthy()
    expect([tagsCalled(call), onClose.mock.calls.length]).toEqual([
      ['FindLockHolders', 'EndLockHolder', 'FindLockHolders'],
      0
    ])
  })
})
