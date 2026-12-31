// @vitest-environment jsdom
import { ServiceKey } from '@shared/plugin/api'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { afterEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../lib/renderer-registry.fake'
import { useServiceAtom } from './use-service-atom'

interface Counter {
  readonly count: Atom.Atom<string>
}

const CounterKey = ServiceKey.make(
  'test.counter',
  (value: unknown): value is Counter => typeof value === 'object' && value !== null
)

const Shown = () => (
  <output>{useServiceAtom(CounterKey, (counter) => counter.count, 'absent')}</output>
)

afterEach(async () => {
  cleanup()
  await startRendererRegistry({})
})

describe('useServiceAtom', () => {
  it('gives `absent` while no plugin provides the key', () => {
    render(<Shown />)

    expect(screen.getByRole('status').textContent).toBe('absent')
  })

  it("gives the value of the provided service's atom and follows its changes", async () => {
    const count = Atom.make('one').pipe(Atom.keepAlive)
    const writes: Array<(value: string) => void> = []
    const counted = Atom.make((get) => {
      writes.push((value) => get.setSelf(value))
      return get(count)
    })
    const registry = await startRendererRegistry({
      counter: (ctx) => ctx.provide(CounterKey, { count: counted })
    })
    await Effect.runPromise(registry.unload('counter'))
    render(<Shown />)

    await act(() => Effect.runPromise(registry.load('counter')))
    const provided = screen.getByRole('status').textContent
    act(() => writes.at(-1)?.('two'))

    expect([provided, screen.getByRole('status').textContent]).toEqual(['one', 'two'])
  })

  it('gives `absent` again once the provider unloads', async () => {
    const count = Atom.make('one')
    const registry = await startRendererRegistry({
      counter: (ctx) => ctx.provide(CounterKey, { count })
    })
    render(<Shown />)
    const provided = screen.getByRole('status').textContent

    await act(() => Effect.runPromise(registry.unload('counter')))

    expect([provided, screen.getByRole('status').textContent]).toEqual(['one', 'absent'])
  })
})
