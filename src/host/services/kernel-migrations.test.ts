import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem } from 'effect'
import { openDatabase } from './database'
import { kernelMigrations } from './kernel-migrations'

const BEFORE_ACK_OWNER = Object.fromEntries(
  Object.entries(kernelMigrations).filter(([key]) => key !== '8_path_ack_owner')
)

const acksOf = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* openDatabase(`${dir}/host.db`, kernelMigrations)
    return yield* sql<{ readonly owner: string; readonly sequence: number }>`
      SELECT owner, sequence FROM path_move_acks ORDER BY owner, sequence`
  })

describe('kernelMigrations', () => {
  it.effect('copies the path move acknowledgements of the kernel workspace to dia-workspace', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-kernel-migrations-' })
      yield* Effect.gen(function* () {
        const sql = yield* openDatabase(`${dir}/host.db`, BEFORE_ACK_OWNER)
        yield* sql`INSERT INTO paths_moved (sequence, from_path, to_path, moved_at)
          VALUES (1, '/a', '/b', 0)`
        yield* sql`INSERT INTO path_move_acks (owner, sequence)
          VALUES ('host:workspace', 1), ('dia-worktrees', 1)`
      }).pipe(Effect.scoped)

      const acks = yield* acksOf(dir)

      assert.deepStrictEqual(acks, [
        { owner: 'dia-workspace', sequence: 1 },
        { owner: 'dia-worktrees', sequence: 1 },
        { owner: 'host:workspace', sequence: 1 }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
