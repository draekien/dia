import { callHost, useList } from '@dia/renderer-plugin'
import { RailRowsSlot } from '@dia-plugin/dia-chat/slots'
import { Effect } from 'effect'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type RailCategoryReport, ReportRailCategories } from '../rail-categories'
import { groupRailRows, railRowKey, unplacedRailRows } from '../session-rail-state'

const PLUGIN = 'dia-chat'

const report = (categories: ReadonlyArray<RailCategoryReport>, statusChanges: number): void => {
  Effect.runFork(
    callHost(PLUGIN, ReportRailCategories, { categories }).pipe(
      Effect.tap(() =>
        Effect.logDebug('Reported the session rail categories', {
          categories: categories.length,
          statusChanges
        })
      ),
      Effect.catch((failure) =>
        Effect.logWarning('Could not report the session rail categories', {
          failure: failure._tag
        })
      )
    )
  )
}

function usePluginStatusChanges(name: string): number {
  const [changes, setChanges] = useState(0)
  useEffect(
    () =>
      window.dia.plugins.onStatusChanged((event) => {
        if (event.name === name) setChanges((count) => count + 1)
      }),
    [name]
  )
  return changes
}

/**
 * Reports the session rail's categories and rows to the dia-chat host entry, which serves them to
 * the `rail_categories` tool: on mount, whenever the rows change, and after each status change of
 * dia-chat, so a reloaded host entry gets them again. Warns once for each row that names no
 * category. Call it from one component that stays mounted while a thread is shown.
 */
export function useRailCategoriesReport(): void {
  const rows = useList(RailRowsSlot)
  const statusChanges = usePluginStatusChanges(PLUGIN)
  const warned = useRef(new Set<string>())
  const categories = useMemo(
    () =>
      groupRailRows(rows).map((category) => ({
        title: category.title,
        rows: category.rows.map((row) => ({
          plugin: row.key.plugin,
          id: row.key.id,
          name: row.name,
          order: row.order
        }))
      })),
    [rows]
  )
  useEffect(() => {
    for (const row of unplacedRailRows(rows)) {
      const key = railRowKey(row)
      if (warned.current.has(key)) continue
      warned.current.add(key)
      Effect.runSync(
        Effect.logWarning('A rail row names no category and is not shown', {
          plugin: row.key.plugin,
          id: row.key.id
        })
      )
    }
  }, [rows])
  useEffect(() => {
    report(categories, statusChanges)
  }, [categories, statusChanges])
}
