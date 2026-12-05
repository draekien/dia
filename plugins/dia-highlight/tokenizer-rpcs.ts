import { Schema } from 'effect'
import { Rpc, type RpcClient, type RpcClientError, RpcGroup } from 'effect/rpc'
import { Line } from './tokens'

/** The tokenizer worker could not load Shiki; `message` says why. */
export class TokenizerLoadFailed extends Schema.TaggedError<TokenizerLoadFailed>()(
  'TokenizerLoadFailed',
  { message: Schema.String }
) {}

/** Succeeds once the worker has loaded Shiki, and fails with `TokenizerLoadFailed` when it could not. */
export const Ready = Rpc.make('Ready', { error: TokenizerLoadFailed })

const BlockId = Schema.Int

/**
 * What `SyncCode` answers: the lines after the client's `knownLines`, or all lines on `reset`, and
 * `covered`: the number of characters of the code the worker now covers, which is the whole code, or
 * 0 after it failed to tokenize the code.
 */
export const CodeTokens = Schema.Struct({
  reset: Schema.Boolean,
  covered: Schema.Int,
  lines: Schema.Array(Line),
  tail: Line
})

/** What `SyncCode` answers, decoded. */
export type CodeTokens = typeof CodeTokens.Type

/**
 * Makes fence `id`'s tokenizer cover its code: the code the worker covered for `id` up to character
 * `from`, followed by `text`, in `language` (an id or alias; `''` for none). `knownLines` is the
 * number of finished lines the client holds. The answer's `lines` are the finished lines after the
 * first `knownLines`, or every finished line when `reset` is true; `tail` is the unfinished last line.
 * Send `from: 0, knownLines: 0` for a fence the worker does not hold yet.
 */
export const SyncCode = Rpc.make('SyncCode', {
  payload: {
    id: BlockId,
    language: Schema.String,
    from: Schema.Int,
    text: Schema.String,
    knownLines: Schema.Int
  },
  success: CodeTokens
})

/** What `AppendDocument` answers. */
export const DocumentTokens = Schema.Struct({ lines: Schema.Array(Line), lineCount: Schema.Int })

/** What `AppendDocument` answers, decoded. */
export type DocumentTokens = typeof DocumentTokens.Type

/**
 * Appends `text` to document `id`, created on its first append in the language chosen from `path`'s
 * extension. Answers the tokens of the lines this append finished, and with `final` also the last
 * line, and `lineCount`: the number of lines tokenized so far for `id`.
 */
export const AppendDocument = Rpc.make('AppendDocument', {
  payload: { id: BlockId, path: Schema.String, text: Schema.String, final: Schema.Boolean },
  success: DocumentTokens
})

/** Drops what the worker holds for fence or document `id`. */
export const Forget = Rpc.make('Forget', { payload: { id: BlockId } })

/** The calls the tokenizer worker serves. */
export const TokenizerRpcs = RpcGroup.make(Ready, SyncCode, AppendDocument, Forget)

/** A client of the tokenizer worker: one Effect-returning method per call in `TokenizerRpcs`. */
export type TokenizerClient = RpcClient.RpcClient<
  RpcGroup.Rpcs<typeof TokenizerRpcs>,
  RpcClientError.RpcClientError
>
