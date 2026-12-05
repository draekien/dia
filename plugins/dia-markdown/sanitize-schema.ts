import { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import { withImagePolicy } from './markdown-images'

type AttributeRule = NonNullable<SanitizeSchema['attributes']>[string][number]

const highlightClass: AttributeRule = ['className', /^th-/]

/**
 * The `rehype-sanitize` schema for dia's Markdown: GitHub's default schema, plus the classes and
 * data attributes TanStack Highlight puts on code blocks, `<style>` removed with its content, and
 * dia's image policy. Run it after `rehype-raw` and after the highlighter, so it sees every element.
 */
export const sanitizeSchema: SanitizeSchema = withImagePolicy({
  ...defaultSchema,
  strip: [...(defaultSchema.strip ?? []), 'style'],
  attributes: {
    ...defaultSchema.attributes,
    pre: [...(defaultSchema.attributes?.pre ?? []), highlightClass, 'dataLanguage', 'dataTitle'],
    span: [...(defaultSchema.attributes?.span ?? []), highlightClass, 'dataLine']
  }
})
