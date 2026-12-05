import { isFilePathCode } from './file-references'
import { percentDecoded } from './markdown-images'

interface Node {
  readonly type: string
  readonly value?: string
  readonly url?: string
  data?: { hProperties?: Record<string, unknown> }
  children?: Node[]
}

const LINK_TYPES = new Set(['link', 'linkReference'])

const markFileReference = (node: Node, reference: string): void => {
  node.data = {
    ...node.data,
    hProperties: { ...node.data?.hProperties, dataFileReference: reference }
  }
}

function markFileReferences(node: Node, inLink: boolean): void {
  if (node.type === 'link' && typeof node.url === 'string')
    markFileReference(node, percentDecoded(node.url))
  if (
    node.type === 'inlineCode' &&
    !inLink &&
    typeof node.value === 'string' &&
    isFilePathCode(node.value)
  )
    markFileReference(node, node.value.trim())
  const childrenInLink = inLink || LINK_TYPES.has(node.type)
  for (const child of node.children ?? []) markFileReferences(child, childrenInLink)
}

/**
 * A remark plugin that marks the Markdown that may name a file with a `data-file-reference`
 * attribute: inline code that reads as a file path (outside any link), holding the trimmed code,
 * and every link, holding its percent-decoded destination. A component reads the attribute and
 * passes it to `fileReferenceOf` to decide whether it opens a file. Add it to react-markdown's
 * `remarkPlugins`, with `dataFileReference` allowed on `a` and `code` by the sanitize schema.
 */
export function remarkFileReferences() {
  return (tree: Node): void => markFileReferences(tree, false)
}
