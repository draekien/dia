// @vitest-environment jsdom
import { HotkeyManager, useHotkey } from '@tanstack/react-hotkeys'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from './alert-dialog'
import { Dialog, DialogContent, DialogTitle } from './dialog'

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
})

const pressCtrlB = () => fireEvent.keyDown(document, { key: 'b', ctrlKey: true })

function WindowHotkey({ onPress }: { readonly onPress: () => void }) {
  useHotkey('Mod+B', onPress, { platform: 'windows' })
  return null
}

function Dialogs({
  outer,
  inner,
  onPress
}: {
  readonly outer: boolean
  readonly inner: boolean
  readonly onPress: () => void
}) {
  return (
    <>
      <WindowHotkey onPress={onPress} />
      <Dialog open={outer}>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <Dialog open={inner}>
            <DialogContent>
              <DialogTitle>Confirm</DialogTitle>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
    </>
  )
}

describe('DialogContent', () => {
  it('lets a window hotkey fire while no dialog is open', () => {
    const presses: Array<string> = []
    render(<Dialogs outer={false} inner={false} onPress={() => presses.push('b')} />)

    pressCtrlB()

    expect(presses).toEqual(['b'])
  })

  it('suspends a window hotkey while a dialog is open', () => {
    const presses: Array<string> = []
    render(<Dialogs outer inner={false} onPress={() => presses.push('b')} />)

    pressCtrlB()

    expect(presses).toEqual([])
  })

  it('keeps a window hotkey suspended after a nested dialog closes inside an open one', () => {
    const presses: Array<string> = []
    const onPress = () => presses.push('b')
    const { rerender } = render(<Dialogs outer inner onPress={onPress} />)
    rerender(<Dialogs outer inner={false} onPress={onPress} />)

    pressCtrlB()

    expect(presses).toEqual([])
  })

  it('fires a hotkey registered inside the open dialog', () => {
    const presses: Array<string> = []
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Command palette</DialogTitle>
          <WindowHotkey onPress={() => presses.push('b')} />
        </DialogContent>
      </Dialog>
    )

    pressCtrlB()

    expect(presses).toEqual(['b'])
  })
})

describe('AlertDialogContent', () => {
  it('suspends a window hotkey while an alert dialog is open', () => {
    const presses: Array<string> = []
    render(
      <>
        <WindowHotkey onPress={() => presses.push('b')} />
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogTitle>Remove project?</AlertDialogTitle>
          </AlertDialogContent>
        </AlertDialog>
      </>
    )

    pressCtrlB()

    expect(presses).toEqual([])
  })
})
