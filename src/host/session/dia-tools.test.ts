import type { PluginInfo, PluginOverrideResult } from '@shared/plugin/manifest'
import { Deferred, Effect, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import {
  type DiaToolResult,
  makePluginTools,
  PluginNameInput,
  PluginOverrideInput,
  type ToolScope,
  toolError,
  toolImage,
  toolText
} from './dia-tools'

const info = (name: string, status: PluginInfo['status'] = { _tag: 'Loaded' }): PluginInfo => ({
  name,
  category: 'feature',
  origin: 'default',
  root: `plugins/${name}`,
  status,
  memoryBytes: 0,
  provides: []
})

const CALLER = 'dia-runs'
const RUN: ToolScope = { runId: 'run-1', labels: [], context: undefined }

const harness = (
  script: {
    readonly reloadResult?: (name: string) => PluginInfo
    readonly overrideResult?: PluginOverrideResult
    readonly turnEnded?: Effect.Effect<void>
  } = {}
) => {
  const log: Array<string> = []
  const tools = makePluginTools(
    {
      reload: (name) =>
        Effect.sync(() => {
          log.push(`reload:${name}`)
          return (script.reloadResult ?? info)(name)
        }),
      setOverride: (name, directory) =>
        Effect.sync(() => {
          log.push(`setOverride:${name}:${directory}`)
          return script.overrideResult ?? { _tag: 'Applied' }
        }),
      clearOverride: (name) => Effect.sync(() => void log.push(`clearOverride:${name}`))
    },
    { plugin: CALLER, turnEnded: () => script.turnEnded ?? Effect.void }
  )
  const tool = (name: string) => {
    const found = tools.find((candidate) => candidate.name === name)
    if (found === undefined) throw new Error(`no tool ${name}`)
    return found
  }
  const call = (name: string, args: Record<string, string>): Promise<DiaToolResult> =>
    Effect.runPromise(tool(name).run(args, RUN))
  return { log, call, tool, tools }
}

describe('plugin tools', () => {
  it('offers exactly the override, reload and clear-override tools', () => {
    expect(
      harness()
        .tools.map((tool) => tool.name)
        .sort()
    ).toEqual(['plugin_clear_override', 'plugin_override', 'plugin_reload'])
  })

  it('reports a plugin that loaded cleanly as a success', async () => {
    const { call } = harness()

    expect(await call('plugin_reload', { name: 'chat' })).toEqual(
      toolText('Plugin "chat" is loaded.')
    )
  })

  it('reports a plugin that is still loading without calling it an error', async () => {
    const { call } = harness({ reloadResult: (name) => info(name, { _tag: 'Loading' }) })

    expect(await call('plugin_reload', { name: 'chat' })).toEqual(
      toolText('Plugin "chat" is still loading.')
    )
  })

  it('reports a plugin that failed to load as an error with the reason', async () => {
    const { call } = harness({
      reloadResult: (name) => info(name, { _tag: 'Failed', message: 'Cannot import "host.ts"' })
    })

    const result = await call('plugin_reload', { name: 'chat' })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('Cannot import "host.ts"') }
    ])
  })

  it('reports a failed reload that left the previous version running as an error', async () => {
    const { call } = harness({
      reloadResult: (name) => info(name, { _tag: 'Loaded', reloadError: 'boom' })
    })

    const result = await call('plugin_reload', { name: 'chat' })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('previous version') }
    ])
    expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('boom') }])
  })

  it('reports a plugin that needs a restart as an error with the reason', async () => {
    const { call } = harness({
      reloadResult: (name) =>
        info(name, { _tag: 'RestartRequired', reason: 'memory', message: 'over the limit' })
    })

    const result = await call('plugin_reload', { name: 'chat' })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('over the limit') }
    ])
  })

  it('sets the override and then reloads the plugin', async () => {
    const { log, call } = harness()

    await call('plugin_override', { name: 'chat', directory: '/work/chat' })

    expect(log).toEqual(['setOverride:chat:/work/chat', 'reload:chat'])
  })

  it('does not reload when the override is refused and says why', async () => {
    const { log, call } = harness({
      overrideResult: { _tag: 'Rejected', message: 'no plugin.json' }
    })

    const result = await call('plugin_override', { name: 'chat', directory: '/work/chat' })

    expect(log.some((entry) => entry.startsWith('reload:'))).toBe(false)
    expect(result).toEqual(toolError('Override refused: no plugin.json'))
  })

  it('clears the override and then reloads the plugin', async () => {
    const { log, call } = harness()

    await call('plugin_clear_override', { name: 'chat' })

    expect(log).toEqual(['clearOverride:chat', 'reload:chat'])
  })

  describe('on the plugin that runs the session', () => {
    it('returns before the turn ends without reloading', async () => {
      const turn = Effect.runSync(Deferred.make<void>())
      const { log, call } = harness({ turnEnded: Deferred.await(turn) })

      const result = await call('plugin_reload', { name: CALLER })

      expect(result).toEqual(
        toolText(`Plugin "${CALLER}" runs this session, so it reloads when this turn ends.`)
      )
      expect(log).toEqual([])
    })

    it('reloads it once when the turn ends', async () => {
      const turn = Effect.runSync(Deferred.make<void>())
      const { log, call } = harness({ turnEnded: Deferred.await(turn) })
      await call('plugin_reload', { name: CALLER })

      Effect.runSync(Deferred.succeed(turn, undefined))

      await vi.waitFor(() => expect(log).toEqual([`reload:${CALLER}`]))
    })
  })

  describe('input schemas', () => {
    it.each(['chat', 'theme-2'])('accepts the plugin name %s', (name) => {
      expect(Schema.is(PluginNameInput)({ name })).toBe(true)
    })

    it.each(['../etc', 'Chat', '', '2fast', 'a b'])('rejects the plugin name "%s"', (name) => {
      expect(Schema.is(PluginNameInput)({ name })).toBe(false)
    })

    it('rejects an empty override directory and accepts any non-empty one', () => {
      expect(Schema.is(PluginOverrideInput)({ name: 'chat', directory: '' })).toBe(false)
      expect(Schema.is(PluginOverrideInput)({ name: 'chat', directory: ' ' })).toBe(true)
    })
  })
})

describe('toolImage', () => {
  it('holds the bytes as standard base64 with the given format', () => {
    expect(toolImage(Uint8Array.of(1, 2, 3), 'image/jpeg')).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: 'AQID'
    })
  })
})
