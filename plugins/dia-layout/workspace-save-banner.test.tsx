// @vitest-environment jsdom
import { RegistryContext } from '@effect/atom-react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeWorkspaceUi, provideWorkspaceUi } from '../dia-workspace/ui.fake'
import { WorkspaceSaveBanner } from './workspace-save-banner'

const provideSaveProblem = async () => {
  const registry = AtomRegistry.make()
  const saveProblem = Atom.make<string | null>(null)
  await provideWorkspaceUi({ ...fakeWorkspaceUi({}), saveProblem })
  const rendered = render(
    <RegistryContext.Provider value={registry}>
      <WorkspaceSaveBanner />
    </RegistryContext.Provider>
  )
  const report = (problem: string | null) => act(() => registry.set(saveProblem, problem))
  return { ...rendered, report }
}

afterEach(cleanup)

describe('WorkspaceSaveBanner', async () => {
  it('renders nothing before the host reports a problem', async () => {
    const { container } = await provideSaveProblem()

    expect(container.textContent).toBe('')
  })

  it('alerts with the problem the host reports and clears it on recovery', async () => {
    const { report } = await provideSaveProblem()

    report('dia could not save your workspace.')
    const shown = screen.getByRole('alert').textContent
    report(null)

    expect([shown, screen.queryByRole('alert')]).toEqual([
      'dia could not save your workspace.',
      null
    ])
  })
})
