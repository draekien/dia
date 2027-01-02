import { parseSync } from 'vite'

/** What each convention requires, worded as the instruction shown when a source file breaks it. */
export const RULES = {
  comment:
    'Delete the comment and make the names and structure say it. Only `/** */` on a public API surface, and tool directives, may stay.',
  'export-doc':
    'Add a `/** */` above the export stating its purpose, inputs, outputs and preconditions, without describing how it works.',
  'parallel-type':
    'Derive the type from its schema (`export type X = typeof XSchema.Type`, or `interface X extends Schema.Schema.Type<typeof XSchema> {}` when recursive).'
} as const

/** The name of one convention in {@link RULES}. */
export type Rule = keyof typeof RULES

/** One place where a source file breaks a convention. `line` starts at 1. */
export interface Finding {
  readonly rule: Rule
  readonly file: string
  readonly line: number
}

interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  // biome-ignore lint/suspicious/noExplicitAny: ESTree children are read by name per node type.
  readonly [key: string]: any
}

const DIRECTIVE =
  /^(@effect-diagnostics|biome-ignore|@ts-|\/ <reference|@vitest-environment|[@#]__PURE__|@vite-ignore)/
const isJsDoc = (comment: { readonly type: string; readonly value: string }) =>
  comment.type === 'Block' && comment.value.startsWith('*')

const isExempt = (file: string) => /\.(test|fake)\.tsx?$/.test(file)

const isVendored = (file: string) => file.includes('/components/ui/')

/**
 * Every convention `source` breaks, where `file` is its repo-relative path with forward slashes. Test and fake files are checked only for
 * comments, and vendored `components/ui` files for nothing.
 */
export const findViolations = (file: string, source: string): ReadonlyArray<Finding> => {
  if (isVendored(file)) return []
  const { program, comments } = parseSync(file, source) as unknown as {
    program: { body: ReadonlyArray<Node> }
    comments: ReadonlyArray<{ type: string; value: string; start: number; end: number }>
  }
  const findings: Array<Finding> = []
  const report = (rule: Rule, offset: number) =>
    findings.push({ rule, file, line: source.slice(0, offset).split('\n').length })

  for (const comment of comments) {
    const isJsxEmpty = comment.value.trim() === ''
    if (!isJsDoc(comment) && !isJsxEmpty && !DIRECTIVE.test(comment.value.trim())) {
      report('comment', comment.start)
    }
  }
  if (isExempt(file)) return findings

  const isDocumented = (statement: Node) =>
    comments.some(
      (comment) =>
        isJsDoc(comment) &&
        comment.end <= statement.start &&
        /^(\s|\/\/[^\n]*\n|\/\*(?!\*)[\s\S]*?\*\/)*$/.test(
          source.slice(comment.end, statement.start)
        )
    )

  const nameOf = (declaration: Node): string | undefined =>
    declaration.id?.name ?? declaration.declarations?.[0]?.id?.name
  const locals = new Map<string, Node>()
  for (const statement of program.body) {
    const name = nameOf(statement)
    if (name && !locals.has(name)) locals.set(name, statement)
  }
  const isUndocumentedLocal = (name: string) => {
    const local = locals.get(name)
    return local !== undefined && !isDocumented(local)
  }

  const documentedNames = new Set<string>()
  for (const statement of program.body) {
    if (!/^Export(Named|Default)Declaration$/.test(statement.type)) continue
    const declaration = statement.declaration
    if (!declaration || declaration.type === 'Identifier') {
      const referenced: ReadonlyArray<string> = declaration
        ? [declaration.name]
        : statement.source
          ? []
          : statement.specifiers.map((specifier: Node) => specifier.local.name)
      if (!isDocumented(statement) && referenced.some(isUndocumentedLocal)) {
        report('export-doc', statement.start)
      }
      continue
    }
    const name = nameOf(declaration)
    if (isDocumented(statement)) {
      if (name) documentedNames.add(name)
    } else if (!name || !documentedNames.has(name)) {
      report('export-doc', statement.start)
    }
  }

  for (const statement of program.body) {
    const declaration: Node = statement.declaration ?? statement
    if (!/^TS(Interface|TypeAlias)Declaration$/.test(declaration.type)) continue
    const name: string = declaration.id.name
    const schema = new RegExp(`const ${name}(Schema)?\\b[^=\\n]*=\\s*Schema\\.`)
    const derived = /typeof\s+[\w.]+\.Type\b|Schema\.Schema\.Type\b/.test(
      source.slice(declaration.start, declaration.end)
    )
    if (schema.test(source) && !derived) report('parallel-type', declaration.start)
  }

  return findings
}
