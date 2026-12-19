import { callHost, Input, SettingsSectionHeading, Skeleton } from '@dia/renderer-plugin'
import { Effect, Option, Schema } from 'effect'
import { type ReactNode, useId, useRef, useState } from 'react'
import { SetTerminalFont } from './calls'
import {
  DEFAULT_TERMINAL_FONT_SIZE,
  type DetectedTerminalFont,
  FontFamily,
  FontSize,
  type TerminalFontSetting
} from './font'
import { useTerminalFontSettings } from './hooks/use-terminal-font-settings'
import type { TerminalFontAtom } from './terminals-panel'

const PLUGIN = 'dia-terminals'
const APP_FONT_LABEL = "dia's monospace font"

const saveSetting = (setting: TerminalFontSetting) =>
  Effect.runFork(
    callHost(PLUGIN, SetTerminalFont, { setting }).pipe(
      Effect.catch((error) =>
        Effect.logWarning('Could not save the terminal font', { reason: error._tag })
      )
    )
  )

const decodeFamily = (text: string) => Schema.decodeUnknownOption(FontFamily)(text.trim())
const decodeSize = (text: string) => Schema.decodeUnknownOption(FontSize)(Number(text))

const detectedLine = (detected: DetectedTerminalFont | null) => {
  if (detected === null)
    return `No Windows Terminal font was found, so terminals use ${APP_FONT_LABEL}.`
  const parts = [detected.family, detected.size === null ? null : `${detected.size} px`].filter(
    (part) => part !== null
  )
  return `Detected from ${detected.source}: ${parts.join(', ')}.`
}

function SettingField({
  label,
  description,
  children
}: {
  readonly label: string
  readonly description: string
  readonly children: (labelId: string) => ReactNode
}) {
  const labelId = useId()
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,auto)] sm:gap-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={labelId} className="text-sm text-foreground">
          {label}
        </span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-2">{children(labelId)}</div>
    </div>
  )
}

/**
 * A text field for one font setting field. Leaving it empty saves null; text that `decode`
 * accepts saves the decoded value on blur or Enter; other text marks the field invalid and saves
 * nothing. Escape puts back `saved`.
 */
function FontInput<A>({
  labelId,
  saved,
  placeholder,
  inputMode,
  decode,
  format,
  onSave
}: {
  readonly labelId: string
  readonly saved: A | null
  readonly placeholder: string
  readonly inputMode?: 'decimal'
  readonly decode: (text: string) => Option.Option<A>
  readonly format: (value: A) => string
  readonly onSave: (value: A | null) => void
}) {
  const savedText = saved === null ? '' : format(saved)
  const [text, setText] = useState(savedText)
  const [invalid, setInvalid] = useState(false)
  const commit = () => {
    if (text.trim() === '') {
      setInvalid(false)
      if (saved !== null) onSave(null)
      return
    }
    const value = decode(text)
    setInvalid(Option.isNone(value))
    if (Option.isSome(value) && format(value.value) !== savedText) onSave(value.value)
  }
  return (
    <Input
      aria-labelledby={labelId}
      aria-invalid={invalid || undefined}
      placeholder={placeholder}
      inputMode={inputMode}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') {
          event.stopPropagation()
          setText(savedText)
          setInvalid(false)
        }
      }}
    />
  )
}

/**
 * The Settings › Terminals page: the font family and size terminals use, each saved on blur or
 * Enter and left to the detected font when empty, under a line naming the font detected from
 * Windows Terminal. It follows `fontAtom`. Add it to `SettingsPagesSlot` with `addEntry`.
 */
export function TerminalSettingsPage({
  fontAtom
}: {
  readonly fontAtom: TerminalFontAtom
}): React.JSX.Element {
  const settings = useTerminalFontSettings(fontAtom)
  const lastSaved = useRef<TerminalFontSetting | null>(null)
  const save = (change: Partial<TerminalFontSetting>, setting: TerminalFontSetting) => {
    const next = { ...(lastSaved.current ?? setting), ...change }
    lastSaved.current = next
    saveSetting(next)
  }
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-6" aria-labelledby="terminal-font-heading">
        <div className="flex flex-col gap-1">
          <SettingsSectionHeading id="terminal-font-heading">Font</SettingsSectionHeading>
          {settings === undefined ? (
            <Skeleton className="h-4 w-64" />
          ) : (
            <p className="text-xs text-muted-foreground">{detectedLine(settings.detected)}</p>
          )}
        </div>
        {settings === undefined ? null : (
          <>
            <SettingField
              label="Font family"
              description="Overrides the detected font. Leave empty to use it."
            >
              {(labelId) => (
                <FontInput
                  labelId={labelId}
                  saved={settings.setting.family}
                  placeholder={settings.detected?.family ?? APP_FONT_LABEL}
                  decode={decodeFamily}
                  format={(family) => family}
                  onSave={(family) => save({ family }, settings.setting)}
                />
              )}
            </SettingField>
            <SettingField
              label="Font size"
              description="In pixels, from 6 to 72. Overrides the detected size. Leave empty to use it."
            >
              {(labelId) => (
                <FontInput
                  labelId={labelId}
                  saved={settings.setting.size}
                  placeholder={String(settings.detected?.size ?? DEFAULT_TERMINAL_FONT_SIZE)}
                  inputMode="decimal"
                  decode={decodeSize}
                  format={String}
                  onSave={(size) => save({ size }, settings.setting)}
                />
              )}
            </SettingField>
          </>
        )}
      </section>
    </div>
  )
}
