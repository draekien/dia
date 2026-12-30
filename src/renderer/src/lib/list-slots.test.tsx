// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@shared/plugin/api'
import { ListSlot } from '@shared/plugin/list-slot'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry, type PluginRegistry } from '@shared/plugin/plugin-registry'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Duration, Effect, Exit, Option, Scope } from 'effect'
import { type ComponentType, useEffect } from 'react'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { addEntry, changeEntry, declareList, useList } from './list-slots'
import { setShippedPlugins, showOriginalUi, useSlotContributions } from './slot-contributions'
import { setPluginRegistry } from './slots'

interface Card {
  readonly id: string
  readonly order: number
  readonly title: string
  readonly icon?: ComponentType
}

const CardsSlot = ListSlot.make<Card>('owner.cards')

const OWNER = 'owner'
const CONTRIBUTOR = 'contributor'

const manifest = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const started: Array<Scope.Closeable> = []

const startRegistry = async (
  setups: Record<string, PluginSetup<PluginServices>>
): Promise<PluginRegistry> => {
  const scope = Effect.runSync(Scope.make())
  started.push(scope)
  const registry = await Effect.runPromise(
    makePluginRegistry<PluginServices>({
      catalog: {
        names: () => Effect.succeed(Object.keys(setups)),
        resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
      },
      loader: {
        peek: (name) => Effect.succeed(manifest(name)),
        load: (name, _root, use) =>
          use({
            manifest: manifest(name),
            resolveSetup: Effect.succeed(Option.fromNullishOr(setups[name])),
            importers: []
          })
      },
      extend: (services) => Effect.succeed(services)
    }).pipe(Scope.provide(scope))
  )
  setPluginRegistry(registry)
  await act(() => Effect.runPromise(registry.start()))
  return registry
}

const Cards = () => (
  <p data-testid="cards">
    {useList(CardsSlot)
      .map((card) => `${card.key.plugin}:${card.key.id}:${card.title}`)
      .join(',')}
  </p>
)

const Contributions = () => (
  <output>{JSON.stringify(useSlotContributions().map(({ _tag, state }) => [_tag, state]))}</output>
)

const Icons = () =>
  useList(CardsSlot).map(({ key, icon: Icon }) =>
    Icon === undefined ? null : (
      <i key={key.id} data-testid="icon">
        <Icon />
      </i>
    )
  )

const shown = () => screen.getByTestId('cards').textContent

const settle = () => act(() => Effect.runPromise(Effect.sleep(Duration.millis(1))))

const run = async (effect: Effect.Effect<unknown>) => {
  await act(() => Effect.runPromise(effect))
  await settle()
}

const declares =
  (onRemove?: (id: string) => void): PluginSetup<PluginServices> =>
  (ctx) =>
    declareList(ctx, CardsSlot, {
      onRemove: (entry) => Effect.sync(() => onRemove?.(entry.key.id))
    })

const adds =
  (...cards: ReadonlyArray<Card>): PluginSetup<PluginServices> =>
  (ctx) =>
    Effect.forEach(cards, (card) => addEntry(ctx, CardsSlot, card), { discard: true })

afterEach(async () => {
  for (const scope of started.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void))
  setShippedPlugins([])
  showOriginalUi(false)
  cleanup()
})

describe('list slots', () => {
  it('lists a contributor’s entries by order and removes them when its scope closes', async () => {
    const registry = await startRegistry({
      [OWNER]: declares(),
      [CONTRIBUTOR]: adds(
        { id: 'tasks', order: 20, title: 'Tasks' },
        { id: 'context', order: 10, title: 'Context' }
      )
    })
    render(<Cards />)
    await settle()
    const whileLoaded = shown()

    await run(registry.unload(CONTRIBUTOR))

    expect(whileLoaded).toBe('contributor:context:Context,contributor:tasks:Tasks')
    expect(shown()).toBe('')
  })

  it('orders entries with the same order by plugin name, then by id', async () => {
    await startRegistry({
      [OWNER]: (ctx) =>
        declareList(ctx, CardsSlot).pipe(
          Effect.andThen(addEntry(ctx, CardsSlot, { id: 'a', order: 5, title: 'A' }))
        ),
      [CONTRIBUTOR]: adds({ id: 'y', order: 5, title: 'Y' }, { id: 'x', order: 5, title: 'X' })
    })
    render(<Cards />)
    await settle()

    expect(shown()).toBe('contributor:x:X,contributor:y:Y,owner:a:A')
  })

  it('replaces an entry the same plugin adds again with the same id', async () => {
    await startRegistry({
      [OWNER]: declares(),
      [CONTRIBUTOR]: adds(
        { id: 'context', order: 10, title: 'First' },
        { id: 'context', order: 10, title: 'Second' }
      )
    })
    render(<Cards />)
    await settle()

    expect(shown()).toBe('contributor:context:Second')
  })

  it('keeps the replacing entry when the scope of the entry it replaced closes', async () => {
    const earlier = Effect.runSync(Scope.make())
    await startRegistry({
      [OWNER]: declares(),
      [CONTRIBUTOR]: (ctx) =>
        addEntry(ctx, CardsSlot, { id: 'context', order: 10, title: 'First' }).pipe(
          Scope.provide(earlier),
          Effect.andThen(addEntry(ctx, CardsSlot, { id: 'context', order: 10, title: 'Second' }))
        )
    })
    render(<Cards />)
    await settle()

    await run(Scope.close(earlier, Exit.void))

    expect(shown()).toBe('contributor:context:Second')
  })

  it('shows nothing while the owner is unloaded and the contributor’s entries once it loads again', async () => {
    const registry = await startRegistry({
      [OWNER]: declares(),
      [CONTRIBUTOR]: adds({ id: 'context', order: 10, title: 'Context' })
    })
    render(<Cards />)
    await settle()

    await run(registry.unload(OWNER))
    const whileUnloaded = shown()
    await run(registry.load(OWNER))

    expect(whileUnloaded).toBe('')
    expect(shown()).toBe('contributor:context:Context')
  })

  it('tells the owner about each entry removed when its contributor closes, but not about a replaced one', async () => {
    const removed: Array<string> = []
    const registry = await startRegistry({
      [OWNER]: declares((id) => removed.push(id)),
      [CONTRIBUTOR]: adds(
        { id: 'context', order: 10, title: 'First' },
        { id: 'context', order: 10, title: 'Second' },
        { id: 'tasks', order: 20, title: 'Tasks' }
      )
    })
    const afterReplace = [...removed]

    await run(registry.unload(CONTRIBUTOR))

    expect(afterReplace).toEqual([])
    expect([...removed].sort()).toEqual(['context', 'tasks'])
  })

  it('rejects an entry that lacks a field of the slot’s entry type', () => {
    const add = (ctx: PluginServices) =>
      // @ts-expect-error a Card needs a title
      addEntry(ctx, CardsSlot, { id: 'x', order: 1 })

    expectTypeOf(add).toBeFunction()
  })
})

describe('changeEntry', () => {
  const CHANGER = 'changer'
  const CONTEXT = { plugin: CONTRIBUTOR, id: 'context' }
  const context = adds({ id: 'context', order: 10, title: 'Context' })

  const start = (changer: PluginSetup<PluginServices>, contributor = context) =>
    startRegistry({ [OWNER]: declares(), [CONTRIBUTOR]: contributor, [CHANGER]: changer })

  const renderCards = async () => {
    render(<Cards />)
    await settle()
  }

  it('changes an entry another plugin added, and restores it when the plugin unloads', async () => {
    const registry = await start((ctx) =>
      changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({ ...entry, title: `${entry.title}!` }))
    )
    await renderCards()
    const changed = shown()

    await run(registry.unload(CHANGER))

    expect([changed, shown()]).toEqual([
      'contributor:context:Context!',
      'contributor:context:Context'
    ])
  })

  it('moves an entry whose order it changes', async () => {
    await start(
      (ctx) => changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({ ...entry, order: 30 })),
      adds(
        { id: 'context', order: 10, title: 'Context' },
        { id: 'tasks', order: 20, title: 'Tasks' }
      )
    )
    await renderCards()

    expect(shown()).toBe('contributor:tasks:Tasks,contributor:context:Context')
  })

  it('changes an entry added after it', async () => {
    const registry = await start((ctx) =>
      changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({ ...entry, title: 'Changed' }))
    )
    await renderCards()
    await run(registry.unload(CONTRIBUTOR))

    await run(registry.load(CONTRIBUTOR))

    expect(shown()).toBe('contributor:context:Changed')
  })

  it('applies changes in order, ties by plugin name, each to the previous result', async () => {
    const appends =
      (suffix: string, order?: number): PluginSetup<PluginServices> =>
      (ctx) =>
        changeEntry(
          ctx,
          CardsSlot,
          CONTEXT,
          (entry) => ({ ...entry, title: entry.title + suffix }),
          order === undefined ? undefined : { order }
        )
    await startRegistry({
      [OWNER]: declares(),
      [CONTRIBUTOR]: context,
      z: appends(' first', -1),
      y: appends(' third'),
      x: appends(' second')
    })
    await renderCards()

    expect(shown()).toBe('contributor:context:Context first second third')
  })

  it('hides an entry when it returns undefined, and tells the owner once', async () => {
    const removed: Array<string> = []
    const registry = await startRegistry({
      [OWNER]: declares((id) => removed.push(id)),
      [CONTRIBUTOR]: context,
      [CHANGER]: (ctx) => changeEntry(ctx, CardsSlot, CONTEXT, () => undefined)
    })
    await renderCards()
    await run(registry.unload(CHANGER))
    await run(registry.load(CHANGER))
    const whileHidden = [shown(), ...removed]

    await run(registry.unload(CONTRIBUTOR))

    expect([whileHidden, removed]).toEqual([['', 'context'], ['context']])
  })

  it('keeps the key and id of an entry whatever the change returns', async () => {
    await start((ctx) =>
      changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({
        ...entry,
        id: 'other',
        key: { plugin: 'someone', id: 'other' }
      }))
    )
    await renderCards()

    expect(shown()).toBe('contributor:context:Context')
  })

  it('leaves the entry unchanged when it throws, and reports the failure', async () => {
    await start((ctx) =>
      changeEntry(ctx, CardsSlot, CONTEXT, () => {
        throw new Error('change broke')
      })
    )
    render(<Contributions />)
    await renderCards()

    expect(shown()).toBe('contributor:context:Context')
    expect(JSON.parse(screen.getByRole('status').textContent ?? '')).toEqual([
      ['Change', { _tag: 'Failed', message: 'change broke' }]
    ])
  })

  describe('of a drawn field', () => {
    it('draws the previous component where the changed one throws', async () => {
      await start(
        (ctx) =>
          changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({
            ...entry,
            icon: () => {
              throw new Error('icon broke')
            }
          })),
        adds({ id: 'context', order: 10, title: 'Context', icon: () => 'original icon' })
      )
      render(<Icons />)
      await settle()

      expect(screen.getByTestId('icon').textContent).toBe('original icon')
    })

    it('keeps a component the change creates mounted while other entries come and go', async () => {
      let mounts = 0
      const registry = await startRegistry({
        [OWNER]: declares(),
        [CONTRIBUTOR]: context,
        [CHANGER]: (ctx) =>
          changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({
            ...entry,
            icon: () => {
              useEffect(() => {
                mounts += 1
              }, [])
              return 'new icon'
            }
          })),
        other: adds({ id: 'other', order: 1, title: 'Other' })
      })
      render(<Icons />)
      await settle()

      await run(registry.unload('other'))

      expect(mounts).toBe(1)
    })
  })

  it('rejects a change that gives a field another type', () => {
    const change = (ctx: PluginServices) =>
      // @ts-expect-error a title is a string
      changeEntry(ctx, CardsSlot, CONTEXT, (entry) => ({ ...entry, title: 1 }))

    expectTypeOf(change).toBeFunction()
  })
})

describe('the original UI', () => {
  it('leaves out the entries and changes of plugins dia does not ship, and tells the owner', async () => {
    const removed: Array<string> = []
    setShippedPlugins([OWNER, CONTRIBUTOR])
    await startRegistry({
      [OWNER]: declares((id) => removed.push(id)),
      [CONTRIBUTOR]: adds({ id: 'context', order: 10, title: 'Context' }),
      mine: (ctx) =>
        addEntry(ctx, CardsSlot, { id: 'mine', order: 1, title: 'Mine' }).pipe(
          Effect.andThen(
            changeEntry(ctx, CardsSlot, { plugin: CONTRIBUTOR, id: 'context' }, (entry) => ({
              ...entry,
              title: 'Changed'
            }))
          )
        )
    })
    render(<Cards />)
    await settle()
    const before = shown()

    act(() => showOriginalUi(true))
    const original = shown()
    act(() => showOriginalUi(false))

    expect([before, original, shown()]).toEqual([
      'mine:mine:Mine,contributor:context:Changed',
      'contributor:context:Context',
      'mine:mine:Mine,contributor:context:Changed'
    ])
    expect(removed).toEqual(['mine'])
  })
})
