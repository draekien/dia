// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceSaveBanner } from './workspace-save-banner'

const installBridge = () => {
  const listeners = new Set<(event: { problem: string | null }) => void>()
  Object.assign(window, {
    dia: {
      onWorkspaceSaveStatusChanged: (listener: (event: { problem: string | null }) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  })
  return (problem: string | null) =>
    act(() => {
      for (const listener of listeners) listener({ problem })
    })
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('WorkspaceSaveBanner', () => {
  it('renders nothing before the host reports a problem', () => {
    installBridge()

    const { container } = render(<WorkspaceSaveBanner />)

    expect(container.textContent).toBe('')
  })

  it('alerts with the problem the host reports and clears it on recovery', () => {
    const report = installBridge()
    render(<WorkspaceSaveBanner />)

    report('dia could not save your workspace.')
    const shown = screen.getByRole('alert').textContent
    report(null)

    expect([shown, screen.queryByRole('alert')]).toEqual([
      'dia could not save your workspace.',
      null
    ])
  })
})
