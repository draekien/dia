import { CardFact } from './card'

/**
 * One labelled fact of a card: `label` in the card's label column and `children` on one line after
 * it, with `title` as the full text on hover. A string child ends in an ellipsis at the card edge; an
 * element child sits in a flex line, where text that should end in an ellipsis carries `truncate`.
 * Render it inside `CardFacts` with the `labelled` layout, as every session rail row is.
 */
export function FactLine({
  label,
  title,
  children
}: {
  readonly label: string
  readonly title?: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <CardFact label={label} title={title}>
      {typeof children === 'string' ? (
        children
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      )}
    </CardFact>
  )
}
