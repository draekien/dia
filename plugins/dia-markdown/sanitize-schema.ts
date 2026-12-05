import { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import { withImagePolicy } from './markdown-images'

/**
 * The `rehype-sanitize` schema for dia's Markdown: GitHub's default schema, plus the `data-meta`
 * attribute that `remarkFenceMeta` puts on a fence's `<code>`, the `data-file-reference` attribute
 * that `remarkFileReferences` puts on `<a>` and `<code>`, `<style>` removed with its content,
 * and dia's image policy. Run it after `rehype-raw`, so it sees every element.
 */
export const sanitizeSchema: SanitizeSchema = withImagePolicy({
  ...defaultSchema,
  strip: [...(defaultSchema.strip ?? []), 'style'],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), 'dataFileReference'],
    code: [...(defaultSchema.attributes?.code ?? []), 'dataMeta', 'dataFileReference']
  }
})
