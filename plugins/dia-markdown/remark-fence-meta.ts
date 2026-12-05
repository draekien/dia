interface Node {
  readonly type: string
  readonly meta?: string | null
  data?: { hProperties?: Record<string, unknown> }
  children?: Node[]
}

function copyMeta(node: Node): void {
  if (node.type === 'code' && typeof node.meta === 'string') {
    node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataMeta: node.meta } }
  }
  node.children?.forEach(copyMeta)
}

/**
 * A remark plugin that keeps a code fence's meta, the text after its language such as `{2}`, as a
 * `data-meta` attribute on the fence's `<code>` element, where a `pre` component can read it. Add it
 * to react-markdown's `remarkPlugins`, with `dataMeta` allowed on `code` by the sanitize schema.
 */
export function remarkFenceMeta() {
  return (tree: Node): void => copyMeta(tree)
}
