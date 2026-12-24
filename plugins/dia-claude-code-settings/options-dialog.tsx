import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@dia/renderer-plugin'
import type { OptionField } from '@dia-plugin/dia-claude-code/calls'
import { type FormEvent, useId, useState } from 'react'
import type { OptionsRequest } from './hooks/state'
import { useOptions, useOptionsRequest, useSaveOptions } from './hooks/use-plugin-options'
import { ReadFailure, ReadPending } from './read-status'

const savedValue = (field: OptionField): string =>
  field.secret._tag === 'Plain' ? field.secret.value : ''

const placeholderOf = (field: OptionField): string | undefined => {
  if (field.secret._tag === 'Sensitive') {
    return field.configured ? 'Saved. Type to replace it.' : 'Not set'
  }
  return field.default === undefined ? undefined : `Default: ${field.default}`
}

function OptionControl({
  field,
  value,
  onChange
}: {
  readonly field: OptionField
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const id = useId()

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>
        {field.title}
        {field.required ? <span className="text-muted-foreground">(required)</span> : null}
      </Label>
      {field.choices === undefined ? (
        <Input
          id={id}
          type={field.secret._tag === 'Sensitive' ? 'password' : 'text'}
          autoComplete="off"
          placeholder={placeholderOf(field)}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Select value={value} onValueChange={(chosen) => onChange(String(chosen))}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue>{value === '' ? (placeholderOf(field) ?? 'Not set') : value}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {field.choices.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {choice}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
      {field.description === '' ? null : (
        <span className="text-xs break-words text-muted-foreground">{field.description}</span>
      )}
    </div>
  )
}

function OptionsForm({
  request,
  fields,
  onClose
}: {
  readonly request: OptionsRequest
  readonly fields: ReadonlyArray<OptionField>
  readonly onClose: () => void
}) {
  const [edits, setEdits] = useState<Readonly<Record<string, string>>>({})
  const { saving, error, save } = useSaveOptions(request)
  const changed = fields.flatMap((field) => {
    const value = edits[field.key]
    return value === undefined || value === savedValue(field) ? [] : [[field.key, value] as const]
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (changed.length === 0 || saving) return
    save(Object.fromEntries(changed))
  }

  return (
    <form className="flex min-h-0 flex-col gap-4" onSubmit={submit}>
      <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto p-1">
        {fields.map((field) => (
          <OptionControl
            key={field.key}
            field={field}
            value={edits[field.key] ?? savedValue(field)}
            onChange={(value) => setEdits((current) => ({ ...current, [field.key]: value }))}
          />
        ))}
      </div>
      {error === undefined ? null : (
        <p role="alert" className="text-xs break-words whitespace-pre-wrap text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={saving} disabled={changed.length === 0}>
          Save options
        </Button>
      </DialogFooter>
    </form>
  )
}

function OptionsContent({
  request,
  onClose
}: {
  readonly request: OptionsRequest
  readonly onClose: () => void
}) {
  const read = useOptions(request)

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="break-all">Options for {request.plugin}</DialogTitle>
        <DialogDescription>
          Claude Code saves these for your user account, whatever scope the plugin is installed at.
        </DialogDescription>
      </DialogHeader>
      <ReadFailure read={read} />
      <ReadPending read={read} />
      {read.value === undefined ? null : read.value.length === 0 ? (
        <p className="text-xs text-muted-foreground">This plugin has no options.</p>
      ) : (
        <OptionsForm request={request} fields={read.value} onClose={onClose} />
      )}
    </DialogContent>
  )
}

/** The form for the options of the plugin whose options were last asked for. */
export function OptionsDialog() {
  const { request, close } = useOptionsRequest()

  return (
    <Dialog open={request !== undefined} onOpenChange={(open) => (open ? undefined : close())}>
      {request === undefined ? null : (
        <OptionsContent key={request.plugin} request={request} onClose={close} />
      )}
    </Dialog>
  )
}
