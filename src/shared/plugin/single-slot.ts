/**
 * A place in the window where one component is drawn, with the props its owner passes (ADR-0112).
 * The owner draws it with `Slot`; any plugin fills it with `fillSlot` or wraps it with `wrapSlot`,
 * all from `@dia/renderer-plugin`. Two keys with the same `name` are the same slot.
 */
export interface SingleSlot<Props extends object> {
  readonly _tag: 'SingleSlot'
  readonly name: string
  readonly _props?: (props: Props) => Props
}

/** Constructors for {@link SingleSlot}. */
export const SingleSlot = {
  /**
   * A slot key named `name` whose components receive `Props`, none by default. Make it in a module
   * the owning plugin exports, and prefix `name` with the owner's plugin name (`threads.row`). A
   * plugin that cannot import that module makes its own key with the same name and props.
   */
  make: <Props extends object = Record<never, never>>(name: string): SingleSlot<Props> => ({
    _tag: 'SingleSlot',
    name
  })
}
