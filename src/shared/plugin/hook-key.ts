/**
 * An operation its owner lets other plugins intercept (ADR-0113). The owner runs the operation with
 * `ctx.runHook`, and any plugin of the same process intercepts it with `ctx.intercept`. `Input` is
 * what an interceptor is told about the call, `Output` what the operation returns and `Failure` the
 * errors it can fail with. Two keys with the same `name` are the same hook.
 */
export interface HookKey<Input, Output, Failure = never> {
  readonly _tag: 'HookKey'
  readonly name: string
  readonly _types?: (types: [Input, Output, Failure]) => [Input, Output, Failure]
}

/** Constructors for {@link HookKey}. */
export const HookKey = {
  /**
   * A key named `name`. Make it in a module the owning plugin exports, and prefix `name` with the
   * owner's plugin name (`tools.call`). A plugin that cannot import that module makes its own key
   * with the same name and types.
   */
  make: <Input, Output, Failure = never>(name: string): HookKey<Input, Output, Failure> => ({
    _tag: 'HookKey',
    name
  })
}
