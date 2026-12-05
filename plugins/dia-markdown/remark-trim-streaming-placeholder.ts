interface Block {
  readonly type: string
  children?: Block[]
}

const containers = ['blockquote', 'list', 'listItem']

function trimTrailingPlaceholder(parent: Block): void {
  const last = parent.children?.at(-1)
  if (last === undefined) return
  if (containers.includes(last.type)) trimTrailingPlaceholder(last)
  const canBeEmpty = last.type === 'heading' || containers.includes(last.type)
  if (canBeEmpty && (last.children ?? []).length === 0) parent.children?.pop()
}

/**
 * A remark plugin for Markdown that is still streaming in: it removes a trailing heading, list item
 * or blockquote that has no content yet, so a reply that so far ends in `#`, `- ` or `>` does not
 * draw an empty block. Add it to react-markdown's `remarkPlugins`.
 */
export function remarkTrimStreamingPlaceholder() {
  return (tree: Block): void => trimTrailingPlaceholder(tree)
}
