// @vitest-environment jsdom
import { RegistryContext } from '@effect/atom-react'
import { ServiceKey } from '@shared/plugin/api'
import { act, cleanup, render } from '@testing-library/react'
import { Effect, Predicate } from 'effect'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { afterEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../lib/renderer-registry.fake'
import { useServiceAtom } from './use-service-atom'

interface Counter {
  readonly count: Atom.Atom<number>
}

const CounterKey = ServiceKey.make(
  'counter',
  (value): value is Counter => Predicate.isObject(value) && Predicate.hasProperty(value, 'count')
)

function Count() {
  return <p>{useServiceAtom(CounterKey, (counter) => counter.count, -1)}</p>
}

afterEach(cleanup)

describe('useServiceAtom', () => {
  it('is the absent value while no plugin provides the key', async () => {
    await startRendererRegistry({})

    const { container } = render(<Count />)

    expect(container.textContent).toBe('-1')
  })

  it("follows the provided service's atom until the providing plugin unloads", async () => {
    const count = Atom.make(1).pipe(Atom.keepAlive)
    const atoms = AtomRegistry.make()
    const registry = await startRendererRegistry({
      counter: (ctx) => ctx.provide(CounterKey, { count })
    })
    const { container } = render(
      <RegistryContext.Provider value={atoms}>
        <Count />
      </RegistryContext.Provider>
    )
    const seen = [container.textContent]

    act(() => atoms.set(count, 2))
    seen.push(container.textContent)
    await act(() => Effect.runPromise(registry.unload('counter')))
    seen.push(container.textContent)

    expect(seen).toEqual(['1', '2', '-1'])
  })
})
