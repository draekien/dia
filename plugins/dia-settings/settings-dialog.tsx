import { sameEntryKey } from '@dia/plugin'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EntryLabelContent,
  PluginBoundary,
  PluginFailed,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useList
} from '@dia/renderer-plugin'
import {
  SETTINGS_GROUPS,
  type SettingsGroup,
  type SettingsPage,
  SettingsPagesSlot,
  type SettingsSection
} from '@dia-plugin/dia-settings/slots'
import type { SettingsLocation } from '@dia-plugin/dia-settings/ui'
import type { PageKey } from '@dia-plugin/dia-workspace/ui'
import { Effect } from 'effect'
import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { CLOSE_SETTINGS_EVENT, OPEN_SETTINGS_EVENT } from './settings-ui'

const pageId = (key: PageKey): string => `${key.plugin}/${key.id}`

type PageSections = {
  readonly requested: ReadonlyMap<string, string | undefined>
  readonly shown: ReadonlyMap<string, SettingsSection | undefined>
}

const NO_SECTIONS: PageSections = { requested: new Map(), shown: new Map() }

const FALLBACK_GROUP: SettingsGroup = 'plugins'

const knownGroup = (group: string | undefined): SettingsGroup | undefined =>
  SETTINGS_GROUPS.find((known) => known.id === group)?.id

const groupOf = (page: SettingsPage): SettingsGroup => knownGroup(page.group) ?? FALLBACK_GROUP

const groupLabelId = (group: SettingsGroup): string => `settings-group-${group}`

const groupPages = <Page extends SettingsPage>(pages: ReadonlyArray<Page>) =>
  SETTINGS_GROUPS.map((group) => ({
    ...group,
    pages: pages.filter((page) => groupOf(page) === group.id)
  })).filter((group) => group.pages.length > 0)

function useUnknownGroupWarnings(pages: ReadonlyArray<SettingsPage & { readonly key: PageKey }>) {
  useEffect(() => {
    for (const page of pages) {
      if (page.group === undefined || knownGroup(page.group) !== undefined) continue
      Effect.runFork(
        Effect.logWarning('Settings page names an unknown group', {
          plugin: page.key.plugin,
          id: page.key.id,
          group: page.group
        })
      )
    }
  }, [pages])
}

/**
 * The Settings dialog: a nav of the pages in `SettingsPagesSlot`, under their `SETTINGS_GROUPS`, beside the selected page under a
 * breadcrumb of `Settings`, the page label and the section the page reports. Add it to the dialogs
 * list; it opens when `SettingsUiKey` is asked to and reopens on the page and section last viewed.
 */
export function SettingsDialog() {
  const pages = useList(SettingsPagesSlot)
  const pagesRef = useRef(pages)
  useEffect(() => {
    pagesRef.current = pages
  })
  const [open, setOpen] = useState(false)
  const [selectedKey, setSelectedKey] = useState<PageKey | undefined>(undefined)
  const [sections, setSections] = useState<PageSections>(NO_SECTIONS)
  useUnknownGroupWarnings(pages)
  const navGroups = useMemo(() => groupPages(pages), [pages])

  useEffect(() => {
    const onOpen = (event: Event) => {
      const location =
        (event as CustomEvent<SettingsLocation | null | undefined>).detail ?? undefined
      if (location !== undefined) {
        const known = pagesRef.current.some((page) => sameEntryKey(page.key, location))
        if (!known) {
          Effect.runFork(
            Effect.logWarning('Settings has no page at the requested location', { location })
          )
        }
        const key = { plugin: location.plugin, id: location.id }
        setSelectedKey(key)
        setSections((current) => ({
          ...current,
          requested: new Map(current.requested).set(pageId(key), location.section)
        }))
      }
      Effect.runFork(Effect.logDebug('Settings opened', { location }))
      setOpen(true)
    }
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen)
  }, [])

  useEffect(() => {
    const onClose = () => setOpen(false)
    window.addEventListener(CLOSE_SETTINGS_EVENT, onClose)
    return () => window.removeEventListener(CLOSE_SETTINGS_EVENT, onClose)
  }, [])

  const selected =
    (selectedKey === undefined
      ? undefined
      : pages.find((page) => sameEntryKey(page.key, selectedKey))) ?? navGroups[0]?.pages[0]
  const selectedId = selected === undefined ? undefined : pageId(selected.key)

  const onSectionShown = useCallback(
    (section: SettingsSection | undefined) => {
      if (selectedId === undefined) return
      setSections((current) => ({
        requested: new Map(current.requested).set(selectedId, section?.id),
        shown: new Map(current.shown).set(selectedId, section)
      }))
    },
    [selectedId]
  )

  const sectionLabel = selectedId === undefined ? undefined : sections.shown.get(selectedId)?.label
  const crumbs = [
    'Settings',
    ...(selected === undefined ? [] : [selected.label]),
    ...(sectionLabel === undefined ? [] : [sectionLabel])
  ]

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="h-[min(48rem,calc(100vh-4rem))] overflow-hidden p-0 sm:max-w-[min(56rem,calc(100%-4rem))]">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">
          Change how dia looks, behaves, which plugins it runs and where it pushes the meta repo.
        </DialogDescription>
        <SidebarProvider
          className="h-full min-h-0 items-start"
          style={{ '--sidebar-width': '12rem' } as CSSProperties}
        >
          <Sidebar collapsible="none" className="h-full border-r">
            <SidebarContent>
              {navGroups.map((group) => (
                <SidebarGroup key={group.id}>
                  <SidebarGroupLabel id={groupLabelId(group.id)}>{group.label}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu aria-labelledby={groupLabelId(group.id)}>
                      {group.pages.map((page) => (
                        <SidebarMenuItem key={pageId(page.key)}>
                          <SidebarMenuButton
                            isActive={
                              selected !== undefined && sameEntryKey(page.key, selected.key)
                            }
                            onClick={() => setSelectedKey(page.key)}
                          >
                            <PluginBoundary
                              plugin={page.key.plugin}
                              at={SettingsPagesSlot.name}
                              resetKey={page.icon}
                            >
                              <page.icon />
                            </PluginBoundary>
                            <span>
                              <EntryLabelContent at={SettingsPagesSlot.name} entry={page} />
                            </span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>
          </Sidebar>
          <section aria-label="Settings page" className="flex h-full min-w-0 flex-1 flex-col">
            <header className="flex h-12 shrink-0 items-center border-b px-4 pr-12">
              <Breadcrumb>
                <BreadcrumbList>
                  {crumbs.map((crumb, index) => (
                    <Fragment key={crumb}>
                      {index === 0 ? null : <BreadcrumbSeparator />}
                      <BreadcrumbItem>
                        {index === crumbs.length - 1 ? (
                          <BreadcrumbPage>{crumb}</BreadcrumbPage>
                        ) : (
                          crumb
                        )}
                      </BreadcrumbItem>
                    </Fragment>
                  ))}
                </BreadcrumbList>
              </Breadcrumb>
            </header>
            <div className="relative min-h-0 flex-1 overflow-auto">
              {selected === undefined || selectedId === undefined ? null : (
                <PluginBoundary
                  key={selectedId}
                  plugin={selected.key.plugin}
                  at={SettingsPagesSlot.name}
                  resetKey={selected.component}
                  fallback={(error, retry) => (
                    <PluginFailed plugin={selected.key.plugin} error={error} onRetry={retry} />
                  )}
                >
                  <selected.component
                    requestedSection={sections.requested.get(selectedId)}
                    lastSection={sections.shown.get(selectedId)?.id}
                    onSectionShown={onSectionShown}
                  />
                </PluginBoundary>
              )}
            </div>
          </section>
        </SidebarProvider>
      </DialogContent>
    </Dialog>
  )
}
