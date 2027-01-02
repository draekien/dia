// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test fingerprints the wire shape.
import { createHash } from 'node:crypto'
import { assert, describe, it } from '@effect/vitest'
import { Schema } from 'effect'
import { type Rpc, RpcSchema } from 'effect/rpc'
import { DiaRpcs, PROTOCOL_VERSION } from './rpc'

const RECORDED = { version: '0.0.46', shape: 'ad29d234648a92c0' }

const wireShape = (schema: Schema.Top): unknown =>
  RpcSchema.isStreamSchema(schema)
    ? { stream: wireShape(schema.success), error: wireShape(schema.error) }
    : Schema.toJsonSchemaDocument(schema)

const fingerprint = () => {
  const procedures = [...DiaRpcs.requests.values()].map((rpc: Rpc.AnyWithProps) => [
    rpc._tag,
    wireShape(rpc.payloadSchema),
    wireShape(rpc.successSchema),
    wireShape(rpc.errorSchema)
  ])
  return createHash('sha256').update(JSON.stringify(procedures)).digest('hex').slice(0, 16)
}

describe('DiaRpcs', () => {
  it('changes shape only together with PROTOCOL_VERSION', () => {
    assert.deepStrictEqual(
      { version: PROTOCOL_VERSION, shape: fingerprint() },
      RECORDED,
      'DiaRpcs or PROTOCOL_VERSION changed. If the shape changed, increment PROTOCOL_VERSION in rpc.ts, then copy both values into RECORDED. A renderer and Host that disagree on the shape must not connect.'
    )
  })
})
