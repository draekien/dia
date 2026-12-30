import type { AnyServiceKey, PluginServices, ServiceKey } from '@shared/plugin/api'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import { nameOf } from '@shared/plugin/service-key'
import { SingleSlot } from '@shared/plugin/single-slot'
import { Effect, Fiber, Option, type Scope, Stream } from 'effect'
import { type ComponentType, createElement, type ReactNode, useEffect, useState } from 'react'
import { PluginBoundary } from '../components/plugin-boundary'
import { PluginFailed } from '../components/plugin-failed'
import {
  contribute,
  type Fill,
  reportFailure,
  useSlotDrawing,
  type Wrap
} from './slot-contributions'

/** The whole window. The layout plugin fills it. */
export const RootSlot = SingleSlot.make('root')
/** The sidebar column, drawn by the layout plugin. The threads plugin fills it. */
export const SidebarSlot = SingleSlot.make('layout.sidebar')
/** The content area below the header row, drawn by the layout plugin while no page is open. */
export const MainSlot = SingleSlot.make('layout.main')
/** The content of the header row beside the sidebar toggle, drawn by the layout plugin for every view. */
export const HeaderSlot = SingleSlot.make('layout.header')
/**
 * The visible thread, or the new thread being written. The chat plugin fills it. Read what is
 * visible with `useView` and `useWorkspace`.
 */
export const ThreadSlot = SingleSlot.make('layout.thread')

let pluginRegistry: PluginRegistry | undefined
const kernelDefaults = new Map<string, ComponentType<object>>()

/**
 * Hands the renderer's plugin registry to {@link useProvided}. Call once, before the first render,
 * with the registry `startRendererPlugins` resolved.
 */
export const setPluginRegistry = (registry: PluginRegistry): void => {
  pluginRegistry = registry
}

/**
 * Sets the component {@link Slot} draws as the children of `slot` when its owner passes none. Call
 * before the first render.
 */
export const setKernelDefault = <Props extends object>(
  slot: SingleSlot<Props>,
  component: ComponentType<Props>
): void => {
  kernelDefaults.set(slot.name, component as ComponentType<object>)
}

/**
 * Draws `component` in `slot`, in place of what its owner or another plugin draws there, until the
 * surrounding scope closes. The highest `priority` (0 by default) is drawn; of equal ones, a plugin
 * dia does not ship comes first, then the first by plugin name. A `component` that throws is
 * replaced by the next filler, then by the owner's own content.
 */
export const fillSlot = <Props extends object>(
  ctx: PluginServices,
  slot: SingleSlot<Props>,
  component: ComponentType<Props>,
  options?: { readonly priority?: number }
): Effect.Effect<void, never, Scope.Scope> =>
  contribute({
    _tag: 'Fill',
    plugin: ctx.name,
    slot: slot.name,
    priority: options?.priority ?? 0,
    component: component as ComponentType<object>
  })

/**
 * Draws `wrapper` around whatever is drawn in `slot`, until the surrounding scope closes. `wrapper`
 * receives the slot's props and the content as `children`. Of several wrappers the lowest `order`
 * (0 by default) is outermost. A `wrapper` that throws is left out and the content stays.
 */
export const wrapSlot = <Props extends object>(
  ctx: PluginServices,
  slot: SingleSlot<Props>,
  wrapper: ComponentType<Props & { readonly children: ReactNode }>,
  options?: { readonly order?: number }
): Effect.Effect<void, never, Scope.Scope> =>
  contribute({
    _tag: 'Wrap',
    plugin: ctx.name,
    slot: slot.name,
    order: options?.order ?? 0,
    component: wrapper as Wrap['component']
  })

const providedValue = (key: AnyServiceKey): unknown => {
  if (pluginRegistry === undefined) return undefined
  // biome-ignore lint/plugin/noRegistryInject: a renderer reads a provided value again each time `changes` emits its key (ADR-0055)
  return Option.getOrUndefined(Effect.runSync(pluginRegistry.inject(key)))
}

/**
 * The value a plugin provides under `key` now, or `undefined` while none is provided or it fails a
 * `ServiceKey`'s check. Re-renders when a plugin starts or stops providing it. Pass a key that
 * stays the same between renders.
 */
export function useProvided<S>(key: ServiceKey<S>): S | undefined
export function useProvided(key: string): unknown
export function useProvided(key: AnyServiceKey): unknown {
  const [value, setValue] = useState(() => providedValue(key))
  useEffect(() => {
    const registry = pluginRegistry
    if (registry === undefined) return
    const name = nameOf(key)
    const refresh = () => setValue(() => providedValue(key))
    const follower = Effect.runFork(
      registry.changes.pipe(
        Stream.filter((changed) => changed === name),
        Stream.runForEach(() =>
          Effect.logDebug('Provided value changed', { key: name }).pipe(
            Effect.andThen(Effect.sync(refresh))
          )
        )
      )
    )
    refresh()
    return () => {
      Effect.runFork(Fiber.interrupt(follower))
    }
  }, [key])
  return value
}

const drawOwn = (slot: string, own: ReactNode): ReactNode => (
  <PluginBoundary
    plugin={`owner of ${slot}`}
    at={slot}
    resetKey={slot}
    fallback={(error, retry) => <PluginFailed error={error} onRetry={retry} />}
  >
    {own}
  </PluginBoundary>
)

const drawFillers = (
  fillers: ReadonlyArray<Fill>,
  props: object,
  own: ReactNode | undefined
): ReactNode => {
  const [filler, ...others] = fillers
  if (filler === undefined) return own
  return (
    <PluginBoundary
      plugin={filler.plugin}
      at={filler.slot}
      resetKey={filler}
      onFailure={(error) => reportFailure(filler, error)}
      fallback={(error, retry) =>
        others.length === 0 && own === undefined ? (
          <PluginFailed plugin={filler.plugin} error={error} onRetry={retry} />
        ) : (
          drawFillers(others, props, own)
        )
      }
    >
      {createElement(filler.component, props)}
    </PluginBoundary>
  )
}

const drawWrapped = (wrap: Wrap, props: object, content: ReactNode): ReactNode => {
  const Wrapper = wrap.component
  return (
    <PluginBoundary
      plugin={wrap.plugin}
      at={wrap.slot}
      resetKey={wrap}
      onFailure={(error) => reportFailure(wrap, error)}
      fallback={() => content}
    >
      <Wrapper {...props}>{content}</Wrapper>
    </PluginBoundary>
  )
}

type SlotProps<Props extends object> = {
  readonly of: SingleSlot<Props>
  readonly children?: ReactNode
  readonly empty?: ReactNode
} & (Record<never, never> extends Props
  ? { readonly props?: NoInfer<Props> }
  : { readonly props: NoInfer<Props> })

/**
 * Draws slot `of`: the first filler a plugin added with `fillSlot`, else `children`, else `empty`,
 * inside every wrapper added with `wrapSlot`. `children` is the owner's own content; `empty` is a
 * notice for when there is nothing to draw. `props` is passed to each filler and wrapper. When a
 * filler or a wrapper is added, released or throws, the content mounts again and loses its
 * component state.
 */
export function Slot<Props extends object>({
  of: slot,
  props = {} as Props,
  children,
  empty
}: SlotProps<Props>): ReactNode {
  const { fillers, wrappers } = useSlotDrawing(slot.name)
  const kernelDefault = kernelDefaults.get(slot.name)
  const own =
    children === undefined && kernelDefault !== undefined
      ? createElement(kernelDefault, props)
      : children
  const ownDrawn = own === undefined ? undefined : drawOwn(slot.name, own)
  const content = fillers.length === 0 ? (ownDrawn ?? empty) : drawFillers(fillers, props, ownDrawn)
  return wrappers.reduceRight<ReactNode>((inner, wrap) => drawWrapped(wrap, props, inner), content)
}
