import { useRailCategoriesReport } from './hooks/use-rail-categories-report'

/**
 * Renders nothing; while mounted, reports the session rail's categories to the dia-chat host
 * entry with {@link useRailCategoriesReport}. Mount it once, in `Chat`.
 */
export function RailCategoriesReporter(): null {
  useRailCategoriesReport()
  return null
}
