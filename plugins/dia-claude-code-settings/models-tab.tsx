// @effect-diagnostics asyncFunction:off -- React callbacks await the Promise-based window.dia bridge; no Effect runtime exists in the renderer.

import {
  Button,
  callHost,
  cn,
  formatWhen,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import { RefreshModels } from '@dia-plugin/dia-agent-adapters/calls'
import type { ModelCatalogState, ModelOption } from '@dia-plugin/dia-agent-adapters/models'
import {
  type AdapterPreferences,
  type AgentDefaults,
  adapterPreferencesOf,
  CREATE_PERMISSION_MODE_OPTIONS,
  disabledPermissionModesFor,
  EMPTY_MODEL_PREFERENCES,
  fitThinkingLevel,
  keepsAModelVisible,
  LAST_VISIBLE_MODEL_MESSAGE,
  type ModelPreference,
  type ModelPreferences,
  offeredPermissionModes,
  permissionModeLabel,
  pickerModels,
  thinkingLevelLabel,
  thinkingLevelsFor
} from '@dia-plugin/dia-agent-adapters/models'
import { DEFAULT_THINKING_LEVEL } from '@dia-plugin/dia-agent-adapters/session'
import { AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import { DateTime, Effect } from 'effect'
import { ChevronRightIcon, EyeOffIcon, RefreshCwIcon, StarIcon, XIcon } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { ADAPTER, runAdapterCall } from './overview-tab'

interface ModelCatalog {
  readonly state: ModelCatalogState | undefined
  readonly refresh: () => void
}

const refreshModels = () =>
  runAdapterCall(
    'refresh the model list',
    callHost('dia-agent-adapters', RefreshModels, { adapter: ADAPTER })
  )

function DefaultsSection({
  models,
  preferences
}: {
  readonly models: ReadonlyArray<ModelOption>
  readonly preferences: ModelPreferences.ModelPreferences
}) {
  const { defaults } = preferences
  const { favourites, others } = pickerModels(models, adapterPreferencesOf(preferences, ADAPTER))
  const listed = [...favourites, ...others]
  const chosen = defaults.selection?.backend === ADAPTER ? defaults.selection.model : undefined
  const model = listed.find((option) => option.value === chosen) ?? listed[0]
  const thinkingLevels = thinkingLevelsFor(model)
  const thinkingLevel = fitThinkingLevel(
    defaults.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
    thinkingLevels
  )
  const permissionMode = defaults.permissionMode ?? 'auto'

  const adapterUi = useProvided(AgentAdaptersUiKey)

  const update = (next: AgentDefaults) => {
    if (adapterUi === undefined) return
    Effect.runFork(adapterUi.setPreferences({ defaults: next }).pipe(Effect.ignore({ log: true })))
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-1">
        <span id="default-model-label" className="text-xs text-muted-foreground">
          Model
        </span>
        <Select
          value={model?.value ?? null}
          onValueChange={(value) => {
            if (value !== null)
              update({ ...defaults, selection: { backend: ADAPTER, model: value } })
          }}
        >
          <SelectTrigger className="w-full" aria-labelledby="default-model-label">
            <SelectValue>{model?.displayName}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {listed.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.displayName}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span id="default-thinking-label" className="text-xs text-muted-foreground">
          Thinking
        </span>
        <Select
          value={thinkingLevel}
          onValueChange={(value) => {
            if (value !== null) update({ ...defaults, thinkingLevel: value })
          }}
        >
          <SelectTrigger className="w-full" aria-labelledby="default-thinking-label">
            <SelectValue>{thinkingLevelLabel(thinkingLevel)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {thinkingLevels.map((level) => (
              <SelectItem key={level} value={level}>
                {thinkingLevelLabel(level)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span id="default-permissions-label" className="text-xs text-muted-foreground">
          Permissions
        </span>
        <Select
          value={permissionMode}
          onValueChange={(value) => {
            if (value !== null) update({ ...defaults, permissionMode: value })
          }}
        >
          <SelectTrigger className="w-full" aria-labelledby="default-permissions-label">
            <SelectValue>{permissionModeLabel(permissionMode)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {adapterUi === undefined ? null : (
              <adapterUi.PermissionModeItems
                options={offeredPermissionModes(
                  CREATE_PERMISSION_MODE_OPTIONS,
                  disabledPermissionModesFor([], model),
                  permissionMode
                )}
              />
            )}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

interface ModelRowEntry {
  readonly value: string
  readonly displayName: string
  readonly offered: boolean
  readonly preference: ModelPreference | undefined
  readonly canHide: boolean
}

function PreferenceToggle({
  label,
  pressed,
  blockedReason,
  onToggle,
  children
}: {
  readonly label: string
  readonly pressed: boolean
  readonly blockedReason: string | undefined
  readonly onToggle: () => void
  readonly children: React.ReactNode
}) {
  const button = (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      tabIndex={-1}
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={blockedReason !== undefined}
      className={cn(pressed ? 'text-foreground' : 'text-muted-foreground', '[&_svg]:size-3.5')}
      onClick={blockedReason === undefined ? onToggle : undefined}
    >
      {children}
    </Button>
  )
  if (blockedReason === undefined) return button
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent>{blockedReason}</TooltipContent>
    </Tooltip>
  )
}

function ModelRow({
  entry,
  active,
  onFocus,
  onSet,
  rowRef
}: {
  readonly entry: ModelRowEntry
  readonly active: boolean
  readonly onFocus: () => void
  readonly onSet: (preference: ModelPreference | null) => void
  readonly rowRef: (element: HTMLLIElement | null) => void
}) {
  const favourite = entry.preference === 'favourite'
  const hidden = entry.preference === 'hidden'
  const hideBlocked = hidden || entry.canHide ? undefined : LAST_VISIBLE_MODEL_MESSAGE
  const toggleFavourite = () => onSet(favourite ? null : 'favourite')
  const toggleHidden = () => onSet(hidden ? null : 'hidden')

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !entry.offered) return
    const key = event.key.toLowerCase()
    if (key === 'f') {
      event.preventDefault()
      toggleFavourite()
    }
    if (key === 'h' && hideBlocked === undefined) {
      event.preventDefault()
      toggleHidden()
    }
  }

  return (
    <li
      ref={rowRef}
      tabIndex={active ? 0 : -1}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      aria-label={entry.displayName}
      className="flex items-center gap-3 rounded-md px-2 py-1.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      data-model={entry.value}
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn('text-sm', hidden ? 'text-muted-foreground' : 'text-foreground')}>
          {entry.displayName}
        </span>
        <span className="truncate font-mono text-xs text-muted-foreground">{entry.value}</span>
        {entry.offered ? null : (
          <span className="text-xs text-muted-foreground">No longer offered</span>
        )}
      </div>
      {entry.offered ? (
        <div className="flex shrink-0 items-center gap-0.5">
          <PreferenceToggle
            label={`Favourite ${entry.displayName}`}
            pressed={favourite}
            blockedReason={undefined}
            onToggle={toggleFavourite}
          >
            <StarIcon fill={favourite ? 'currentColor' : 'none'} />
          </PreferenceToggle>
          <PreferenceToggle
            label={`Hide ${entry.displayName}`}
            pressed={hidden}
            blockedReason={hideBlocked}
            onToggle={toggleHidden}
          >
            <EyeOffIcon />
          </PreferenceToggle>
        </div>
      ) : (
        <Button type="button" size="sm" variant="ghost" tabIndex={-1} onClick={() => onSet(null)}>
          <XIcon />
          Remove
        </Button>
      )}
    </li>
  )
}

interface ModelSections {
  readonly favourites: ReadonlyArray<ModelRowEntry>
  readonly others: ReadonlyArray<ModelRowEntry>
  readonly hidden: ReadonlyArray<ModelRowEntry>
}

const modelSections = (
  models: ReadonlyArray<ModelOption>,
  preferences: AdapterPreferences
): ModelSections => {
  const entryFor = (value: string): ModelRowEntry => {
    const model = models.find((option) => option.value === value)
    return {
      value,
      displayName: model?.displayName ?? value,
      offered: model !== undefined,
      preference: preferences.models[value],
      canHide: model !== undefined && keepsAModelVisible(models, preferences, model.value, 'hidden')
    }
  }
  const favourites = Object.entries(preferences.models)
    .filter(([, preference]) => preference === 'favourite')
    .map(([value]) => entryFor(value))
  const modelsWith = (preference: ModelPreference | undefined) =>
    models
      .filter((model) => preferences.models[model.value] === preference)
      .map((model) => entryFor(model.value))
  return { favourites, others: modelsWith(undefined), hidden: modelsWith('hidden') }
}

function ModelList({
  sections,
  onSet
}: {
  readonly sections: ModelSections
  readonly onSet: (model: string, preference: ModelPreference | null) => void
}) {
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [active, setActive] = useState({ value: '', index: 0 })
  const rows = useRef(new Map<string, HTMLLIElement>())
  const restoreFocus = useRef(false)
  if (hiddenOpen && sections.hidden.length === 0) setHiddenOpen(false)
  const shown = [...sections.favourites, ...sections.others, ...(hiddenOpen ? sections.hidden : [])]
  const found = shown.findIndex((entry) => entry.value === active.value)
  const activeIndex = found === -1 ? Math.min(active.index, shown.length - 1) : found
  const activeValue = shown[activeIndex]?.value

  useEffect(() => {
    if (!restoreFocus.current || document.activeElement !== document.body) return
    restoreFocus.current = false
    if (activeValue !== undefined) rows.current.get(activeValue)?.focus()
  })

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step === 0 || !(event.target instanceof HTMLLIElement)) return
    event.preventDefault()
    const next = Math.max(0, Math.min(shown.length - 1, activeIndex + step))
    rows.current.get(shown[next].value)?.focus()
  }

  const row = (entry: ModelRowEntry) => (
    <ModelRow
      key={entry.value}
      entry={entry}
      active={entry.value === activeValue}
      onFocus={() => setActive({ value: entry.value, index: shown.indexOf(entry) })}
      onSet={(preference) => {
        restoreFocus.current = true
        onSet(entry.value, preference)
      }}
      rowRef={(element) => {
        if (element === null) rows.current.delete(entry.value)
        else rows.current.set(entry.value, element)
      }}
    />
  )
  const section = (title: string, entries: ReadonlyArray<ModelRowEntry>) =>
    entries.length === 0 ? null : (
      <div className="flex flex-col gap-0.5">
        <h4 className="px-2 py-1 text-xs text-muted-foreground">{title}</h4>
        <ul aria-label={title} className="flex flex-col">
          {entries.map(row)}
        </ul>
      </div>
    )

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move focus between the focusable rows inside
    <div
      className="flex flex-col gap-2"
      onKeyDown={move}
      onBlur={(event) => {
        if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) {
          restoreFocus.current = false
        }
      }}
    >
      {section('Favourites', sections.favourites)}
      {section('Other models', sections.others)}
      {sections.hidden.length === 0 ? null : (
        <div className="flex flex-col gap-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={hiddenOpen}
            aria-controls={hiddenOpen ? 'hidden-models' : undefined}
            className="self-start text-muted-foreground"
            onClick={() => setHiddenOpen((open) => !open)}
          >
            <ChevronRightIcon
              data-icon="inline-start"
              className={cn(
                'transition-transform duration-150 ease-out motion-reduce:transition-none',
                hiddenOpen && 'rotate-90'
              )}
            />
            Hidden ({sections.hidden.length})
          </Button>
          {hiddenOpen ? (
            <ul id="hidden-models" aria-label="Hidden" className="flex flex-col">
              {sections.hidden.map(row)}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  )
}

function ModelsSection({
  catalog,
  preferences
}: {
  readonly catalog: ModelCatalog
  readonly preferences: AdapterPreferences
}) {
  const { state, refresh } = catalog
  const [refusal, setRefusal] = useState<string | undefined>(undefined)
  const refreshing = state !== undefined && state._tag !== 'Loading' && state.refreshing

  const adapterUi = useProvided(AgentAdaptersUiKey)

  const set = async (model: string, preference: ModelPreference | null) => {
    if (adapterUi === undefined) return
    const refused = await Effect.runPromise(
      adapterUi.setPreferences({ adapter: ADAPTER, model, preference }).pipe(
        Effect.as(undefined),
        Effect.catchTag('LastVisibleModel', (refusal) => Effect.succeed(refusal.message))
      )
    )
    setRefusal(refused)
  }

  const refreshButton = (label: string) => (
    <Button type="button" size="sm" variant="outline" loading={refreshing} onClick={refresh}>
      <RefreshCwIcon data-icon="inline-start" />
      {label}
    </Button>
  )

  if (state === undefined || state._tag === 'Loading') {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-52" />
      </div>
    )
  }

  if (state._tag === 'Unavailable') {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-foreground">Couldn't load models</span>
          {refreshButton('Retry')}
        </div>
        <p className="max-h-32 overflow-y-auto font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">
          {state.message}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <ModelList
        sections={modelSections(state.models, preferences)}
        onSet={(model, preference) => void set(model, preference)}
      />
      <div className="flex items-center justify-between gap-2 px-2">
        <span
          className="text-xs text-muted-foreground tabular-nums"
          title={state.lastRefreshError ?? undefined}
        >
          {state.lastRefreshError === undefined ? 'List from' : "Couldn't refresh. List from"}{' '}
          {formatWhen(DateTime.formatIso(state.fetchedAt))}
        </span>
        {refreshButton('Refresh')}
      </div>
      <p role="status" className="px-2 text-xs text-foreground empty:hidden">
        {refusal}
      </p>
      <p className="px-2 text-xs text-muted-foreground">
        Press <kbd className="font-mono">F</kbd> to favourite or <kbd className="font-mono">H</kbd>{' '}
        to hide the focused model.
      </p>
    </div>
  )
}

/**
 * The Models tab of the Claude Code adapter: the defaults new agents start with, and the model
 * list with favourite and hidden toggles. It sizes to its content.
 */
export function ClaudeCodeModels() {
  const catalog: ModelCatalog = {
    state: useServiceAtom(AgentAdaptersUiKey, (ui) => ui.models(ADAPTER), undefined),
    refresh: refreshModels
  }
  const preferences =
    useServiceAtom(AgentAdaptersUiKey, (ui) => ui.preferences(ADAPTER), undefined) ??
    EMPTY_MODEL_PREFERENCES
  const models = catalog.state?._tag === 'Ready' ? catalog.state.models : []

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3" aria-labelledby="defaults-heading">
        <SettingsSectionHeading id="defaults-heading">
          Defaults for new agents
        </SettingsSectionHeading>
        <DefaultsSection models={models} preferences={preferences} />
      </section>
      <section className="flex flex-col gap-3 border-t pt-6" aria-labelledby="models-heading">
        <SettingsSectionHeading id="models-heading">Models</SettingsSectionHeading>
        <ModelsSection catalog={catalog} preferences={adapterPreferencesOf(preferences, ADAPTER)} />
      </section>
    </div>
  )
}
