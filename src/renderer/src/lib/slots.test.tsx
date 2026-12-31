// @vitest-environment jsdom
import type { PluginServices } from '@shared/plugin/api'
import { SingleSlot } from '@shared/plugin/single-slot'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Effect, Exit, Scope } from 'effect'
import { type ReactNode, useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setShippedPlugins, showOriginalUi, useSlotContributions } from './slot-contributions'
import { fillSlot, Slot, setKernelDefault, wrapSlot } from './slots'

const RowSlot = SingleSlot.make<{ readonly name: string }>('test.row')
const PanelSlot = SingleSlot.make('test.panel')

const services = (name: string): PluginServices => ({
  name,
  inject: () => Effect.die(new Error('not used')),
  whenProvided: () => Effect.die(new Error('not used')),
  provide: () => Effect.die(new Error('not used')),
  runHook: (_key, _input, operation) => operation,
  intercept: () => Effect.die(new Error('not used'))
})

const opened: Array<Scope.Closeable> = []

const contribute = async (contribution: Effect.Effect<void, never, Scope.Scope>) => {
  const scope = Effect.runSync(Scope.make())
  opened.push(scope)
  await act(() => Effect.runPromise(contribution.pipe(Scope.provide(scope))))
  return () => act(() => Effect.runPromise(Scope.close(scope, Exit.void)))
}

const text = (content: string) => () => <p>{content}</p>

const throws = (message: string) => (): ReactNode => {
  throw new Error(message)
}

const Contributions = () => <output>{useSlotContributions().map((each) => each.state._tag)}</output>

const Listed = () => (
  <output>
    {JSON.stringify(
      useSlotContributions().map(({ plugin, _tag, state }) => ({ plugin, _tag, state }))
    )}
  </output>
)

const Counted = ({ onDrawn }: { readonly onDrawn: () => void }) => {
  useEffect(() => onDrawn())
  return null
}

const shown = (container: HTMLElement) => container.textContent

afterEach(async () => {
  for (const scope of opened.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void))
  setShippedPlugins([])
  showOriginalUi(false)
  cleanup()
})

describe('Slot', () => {
  it('draws the owner’s children until a plugin fills the slot, and again after its scope closes', async () => {
    const { container } = render(<Slot of={PanelSlot}>original</Slot>)
    const before = shown(container)

    const release = await contribute(fillSlot(services('a'), PanelSlot, text('filled')))
    const whileFilled = shown(container)
    await release()

    expect([before, whileFilled, shown(container)]).toEqual(['original', 'filled', 'original'])
  })

  it('draws `empty` only while there is neither a filler nor children', async () => {
    const { container } = render(<Slot of={PanelSlot} empty={<p>nothing here</p>} />)
    const before = shown(container)

    await contribute(fillSlot(services('a'), PanelSlot, text('filled')))

    expect([before, shown(container)]).toEqual(['nothing here', 'filled'])
  })

  it('draws the kernel default as the children of a slot whose owner passes none', () => {
    const DefaultSlot = SingleSlot.make('test.kernelDefault')
    setKernelDefault(DefaultSlot, text('kernel content'))

    const { container } = render(<Slot of={DefaultSlot} />)

    expect(shown(container)).toBe('kernel content')
  })

  it('passes the owner’s props to a filler and to a wrapper', async () => {
    await contribute(fillSlot(services('a'), RowSlot, ({ name }) => <span>{`fill ${name}`}</span>))
    await contribute(
      wrapSlot(services('b'), RowSlot, ({ name, children }) => (
        <>
          {`wrap ${name}: `}
          {children}
        </>
      ))
    )

    const { container } = render(<Slot of={RowSlot} props={{ name: 'one' }} />)

    expect(shown(container)).toBe('wrap one: fill one')
  })

  it('accepts a filler from a key made apart with the same name', async () => {
    await contribute(fillSlot(services('a'), SingleSlot.make('test.panel'), text('filled')))

    const { container } = render(<Slot of={PanelSlot}>original</Slot>)

    expect(shown(container)).toBe('filled')
  })

  describe('with several fillers', () => {
    it('draws the highest priority, and the next one when it is released', async () => {
      await contribute(fillSlot(services('a'), PanelSlot, text('low')))
      const release = await contribute(
        fillSlot(services('b'), PanelSlot, text('high'), { priority: 1 })
      )
      const { container } = render(<Slot of={PanelSlot} />)
      const before = shown(container)

      await release()

      expect([before, shown(container)]).toEqual(['high', 'low'])
    })

    it('draws a plugin dia does not ship before a shipped one of equal priority', async () => {
      setShippedPlugins(['dia-a'])
      await contribute(fillSlot(services('dia-a'), PanelSlot, text('shipped')))
      await contribute(fillSlot(services('mine'), PanelSlot, text('mine')))

      const { container } = render(<Slot of={PanelSlot} />)

      expect(shown(container)).toBe('mine')
    })

    it('draws the first by plugin name when neither is shipped', async () => {
      await contribute(fillSlot(services('b'), PanelSlot, text('from b')))
      await contribute(fillSlot(services('a'), PanelSlot, text('from a')))

      const { container } = render(<Slot of={PanelSlot} />)

      expect(shown(container)).toBe('from a')
    })

    it('draws the last one a plugin registered when it fills the slot twice', async () => {
      await contribute(fillSlot(services('a'), PanelSlot, text('first')))
      await contribute(fillSlot(services('a'), PanelSlot, text('second')))

      const { container } = render(<Slot of={PanelSlot} />)

      expect(shown(container)).toBe('second')
    })
  })

  describe('with several wrappers', () => {
    const brackets =
      (open: string, close: string) =>
      ({ children }: { readonly children: ReactNode }) => (
        <>
          {open}
          {children}
          {close}
        </>
      )

    it('puts the lower order outside, whatever the plugin names', async () => {
      await contribute(wrapSlot(services('a'), PanelSlot, brackets('(', ')'), { order: 2 }))
      await contribute(wrapSlot(services('b'), PanelSlot, brackets('[', ']'), { order: 1 }))

      const { container } = render(<Slot of={PanelSlot}>x</Slot>)

      expect(shown(container)).toBe('[(x)]')
    })

    it('orders equal wrappers by plugin name, then by registration', async () => {
      await contribute(wrapSlot(services('b'), PanelSlot, brackets('<', '>')))
      await contribute(wrapSlot(services('a'), PanelSlot, brackets('(', ')')))
      await contribute(wrapSlot(services('a'), PanelSlot, brackets('[', ']')))

      const { container } = render(<Slot of={PanelSlot}>x</Slot>)

      expect(shown(container)).toBe('([<x>])')
    })
  })

  describe('when a component throws while drawing', () => {
    it('draws the next filler', async () => {
      await contribute(fillSlot(services('b'), PanelSlot, text('next')))
      await contribute(fillSlot(services('a'), PanelSlot, throws('a broke'), { priority: 1 }))

      const { container } = render(<Slot of={PanelSlot}>original</Slot>)

      expect(shown(container)).toBe('next')
    })

    it('draws the owner’s children once every filler threw', async () => {
      await contribute(fillSlot(services('a'), PanelSlot, throws('a broke')))
      await contribute(fillSlot(services('b'), PanelSlot, throws('b broke')))

      const { container } = render(<Slot of={PanelSlot}>original</Slot>)

      expect(shown(container)).toBe('original')
    })

    it('shows which plugin failed, and tries again on request, when nothing else can be drawn', async () => {
      let broken = true
      await contribute(
        fillSlot(services('mine'), PanelSlot, () => {
          if (broken) throw new Error('mine broke')
          return <p>working</p>
        })
      )
      const { container } = render(<Slot of={PanelSlot} empty={<p>nothing here</p>} />)
      const failed = screen.getByText('The mine plugin failed to show this')

      broken = false
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

      expect(failed).toBeTruthy()
      expect(shown(container)).toBe('working')
    })

    it('draws the content without a wrapper that throws, and keeps the other wrappers', async () => {
      await contribute(wrapSlot(services('a'), PanelSlot, throws('a broke')))
      await contribute(
        wrapSlot(services('b'), PanelSlot, ({ children }) => (
          <>
            {'b:'}
            {children}
          </>
        ))
      )

      const { container } = render(<Slot of={PanelSlot}>original</Slot>)

      expect(shown(container)).toBe('b:original')
    })

    it('keeps the wrappers around the owner’s children when those throw, and blames no plugin', async () => {
      await contribute(
        wrapSlot(services('a'), PanelSlot, ({ children }) => (
          <>
            {'a:'}
            {children}
          </>
        ))
      )
      const Broken = throws('owner broke')

      const { container } = render(
        <>
          <Slot of={PanelSlot}>
            <Broken />
          </Slot>
          <Contributions />
        </>
      )

      expect(shown(container)).toContain('a:')
      expect(screen.getByText('This failed to show')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe('Drawn')
    })

    it('fails only the occurrence that threw', async () => {
      await contribute(
        fillSlot(services('a'), RowSlot, ({ name }) => {
          if (name === 'bad') throw new Error('bad row')
          return <span>{`filled ${name}`}</span>
        })
      )

      const { container } = render(
        <>
          <Slot of={RowSlot} props={{ name: 'good' }}>
            original
          </Slot>
          {', '}
          <Slot of={RowSlot} props={{ name: 'bad' }}>
            original
          </Slot>
        </>
      )

      expect(shown(container)).toBe('filled good, original')
    })
  })

  it('does not draw an occurrence of another slot again when a slot is filled', async () => {
    const drawn = vi.fn()
    render(
      <Slot of={PanelSlot}>
        <Counted onDrawn={drawn} />
      </Slot>
    )
    const before = drawn.mock.calls.length

    await contribute(fillSlot(services('a'), RowSlot, () => null))

    expect(drawn.mock.calls.length).toBe(before)
  })
})

describe('the original UI', () => {
  it('leaves out the fillers and wrappers of plugins dia does not ship until it is turned off', async () => {
    setShippedPlugins(['dia-a'])
    await contribute(fillSlot(services('dia-a'), PanelSlot, text('shipped')))
    await contribute(fillSlot(services('mine'), PanelSlot, text('mine')))
    await contribute(
      wrapSlot(services('mine'), PanelSlot, ({ children }) => (
        <>
          {'wrapped '}
          {children}
        </>
      ))
    )
    const { container } = render(<Slot of={PanelSlot} />)
    const before = shown(container)

    act(() => showOriginalUi(true))
    const original = shown(container)
    act(() => showOriginalUi(false))

    expect([before, original, shown(container)]).toEqual([
      'wrapped mine',
      'shipped',
      'wrapped mine'
    ])
  })
})

describe('useSlotContributions', () => {
  const listed = () => JSON.parse(screen.getByRole('status').textContent ?? '')

  it('names the plugin a drawn filler hides, and the plugin a hidden filler is behind', async () => {
    setShippedPlugins(['dia-a'])
    await contribute(fillSlot(services('dia-a'), PanelSlot, text('shipped')))
    await contribute(fillSlot(services('mine'), PanelSlot, text('mine')))

    render(<Listed />)

    expect(listed()).toEqual([
      { plugin: 'dia-a', _tag: 'Fill', state: { _tag: 'Behind', plugin: 'mine' } },
      { plugin: 'mine', _tag: 'Fill', state: { _tag: 'Drawn', hides: 'dia-a' } }
    ])
  })

  it('reports a filler and a wrapper that threw, with the message', async () => {
    await contribute(fillSlot(services('a'), PanelSlot, throws('a broke')))
    await contribute(wrapSlot(services('b'), PanelSlot, throws('b broke')))

    render(
      <>
        <Slot of={PanelSlot}>original</Slot>
        <Listed />
      </>
    )

    expect(listed()).toEqual([
      { plugin: 'a', _tag: 'Fill', state: { _tag: 'Failed', message: 'a broke' } },
      { plugin: 'b', _tag: 'Wrap', state: { _tag: 'Failed', message: 'b broke' } }
    ])
  })

  it('lists the same contributions while the original UI is shown', async () => {
    setShippedPlugins(['dia-a'])
    await contribute(fillSlot(services('mine'), PanelSlot, text('mine')))
    render(<Listed />)

    act(() => showOriginalUi(true))

    expect(listed()).toEqual([{ plugin: 'mine', _tag: 'Fill', state: { _tag: 'Drawn' } }])
  })
})
