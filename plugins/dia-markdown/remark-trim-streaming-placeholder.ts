interface Block {
  readonly type: string
  children?: Block[]
}

function isEmptyPlaceholder(block: Block): boolean {
  if (block.type === 'heading') return (block.children ?? []).length === 0
  if (!['blockquote', 'list', 'listItem'].includes(block.type)) return false
  trimTrailingPlaceholder(block)
  return (block.children ?? []).length === 0
}

function trimTrailingPlaceholder(parent: Block): void {
  const children = parent.children
  const last = children?.at(-1)
  if (children !== undefined && last !== undefined && isEmptyPlaceholder(last)) children.pop()
}

/**
 * A remark plugin for Markdown that is still streaming in: it removes a trailing heading, list item
 * or blockquote that has no content yet, so a reply that so far ends in `#`, `- ` or `>` does not
 * draw an empty block. Add it to react-markdown's `remarkPlugins`.
 */
export function remarkTrimStreamingPlaceholder() {
  return (tree: Block): void => trimTrailingPlaceholder(tree)
}
