import { Schema } from 'effect'

/**
 * The longest `html` an agent may pass to `html_preview`, in characters: the capture's
 * 512,000-character limit less room for the CSP, theme tokens and height reporter around it.
 */
export const PREVIEW_HTML_MAX = 500_000

/**
 * What an agent passes to `html_preview`. The host decodes a call with it; the renderer decodes a
 * stored call's `input` with it to rebuild the preview.
 */
export const HtmlPreviewInput = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)).annotate({
    description: 'A short title shown above the preview.'
  }),
  html: Schema.String.check(Schema.isMaxLength(PREVIEW_HTML_MAX)).annotate({
    description:
      'A self-contained HTML document or fragment. Inline <style> and <script> only: the preview ' +
      'loads nothing from the network and cannot navigate. Use the CSS variables ' +
      '--dia-background, --dia-surface, --dia-ink, --dia-ink-muted, --dia-border, --dia-primary, ' +
      "--dia-primary-text and --dia-chart-1 to --dia-chart-5 to match dia's light or dark theme. " +
      'Use --dia-primary for fills and borders, and --dia-primary-text for orange text and links.'
  }),
  screenshotWidth: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1600 })).annotate({
      description:
        'Viewport width, in CSS pixels, of the screenshot returned to you. Default 720. The ' +
        "user's preview is as wide as the thread."
    })
  )
})
export type HtmlPreviewInput = typeof HtmlPreviewInput.Type
