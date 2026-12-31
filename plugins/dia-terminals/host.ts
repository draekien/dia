import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Config, Effect, Option, Ref } from 'effect'
import {
  FollowTerminalFont,
  FollowTerminalOutput,
  FollowTerminals,
  OpenTerminal,
  RemoveTerminal,
  ResizeTerminal,
  SetTerminalFont,
  StopTerminal,
  WriteTerminal
} from './calls'
import { makeTerminalFontSettings } from './font-settings'
import { makeTerminals } from './pty-terminals'
import { TerminalsKey } from './terminals'
import { detectWindowsTerminalFont } from './windows-terminal-font'

const cwdOf = (provided: Ref.Ref<Option.Option<Runs>>) => (runId: string) =>
  Effect.gen(function* () {
    const runs = yield* Ref.get(provided)
    if (Option.isNone(runs)) return Option.none<string>()
    const list = yield* runs.value.list
    return Option.fromUndefinedOr(list.find((run) => run.runId === runId)?.cwd)
  })

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const runs = yield* Ref.make(Option.none<Runs>())
    yield* ctx.whenProvided([RunsKey], ({ runs: current }) =>
      Effect.acquireRelease(Ref.set(runs, Option.some(current)), () => Ref.set(runs, Option.none()))
    )
    const terminals = yield* makeTerminals(cwdOf(runs))
    yield* ctx.provide(TerminalsKey, terminals)
    yield* ctx.serve(FollowTerminals, ({ runId }) => terminals.list(runId))
    yield* ctx.serve(OpenTerminal, ({ runId }) => terminals.open(runId))
    yield* ctx.serve(FollowTerminalOutput, ({ terminalId }) => terminals.output(terminalId))
    yield* ctx.serve(WriteTerminal, ({ terminalId, data }) => terminals.write(terminalId, data))
    yield* ctx.serve(ResizeTerminal, ({ terminalId, cols, rows }) =>
      terminals.resize(terminalId, cols, rows)
    )
    yield* ctx.serve(StopTerminal, ({ terminalId }) => terminals.stop(terminalId))
    yield* ctx.serve(RemoveTerminal, ({ terminalId }) => terminals.remove(terminalId))
    const localAppData = yield* Config.String('LOCALAPPDATA').pipe(
      Config.option,
      Effect.orElseSucceed(() => Option.none<string>())
    )
    const detected =
      process.platform === 'win32'
        ? yield* detectWindowsTerminalFont(Option.getOrUndefined(localAppData))
        : Option.none()
    const font = yield* makeTerminalFontSettings(ctx.dataDir, detected)
    yield* ctx.serve(FollowTerminalFont, () => font.follow)
    yield* ctx.serve(SetTerminalFont, ({ setting }) => font.set(setting))
    yield* Effect.logInfo('Terminals provided', { plugin: ctx.name })
  }).pipe(Effect.provide([NodeCrypto.layer, NodeServices.layer]))

export default setup
