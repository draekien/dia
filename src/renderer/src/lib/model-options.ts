/**
 * The model in `state` whose `value` is `value`, or `undefined` while no list is loaded or when
 * the list does not include it.
 */
export const findModelOption = <M extends { readonly value: string }>(
  state:
    | { readonly _tag: 'Loading' | 'Unavailable' }
    | { readonly _tag: 'Ready'; readonly models: ReadonlyArray<M> }
    | undefined,
  value: string | undefined
): M | undefined =>
  state?._tag === 'Ready' ? state.models.find((option) => option.value === value) : undefined
