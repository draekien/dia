// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test reads the repo's sources from disk.
import { execFileSync } from 'node:child_process'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test reads the repo's sources from disk.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { assert, describe, it } from '@effect/vitest'
import { type Finding, findViolations, RULES, type Rule } from './conventions'

const BASELINE = 'scripts/conventions-baseline.json'

type Counts = Record<string, Record<string, number>>

const check = (source: string, file = 'plugins/dia-example/example.ts') =>
  findViolations(file, source).map((finding) => finding.rule)

const sources = () =>
  execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', 'src', 'plugins', 'scripts', 'vite'],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter((file) => /\.tsx?$/.test(file) && existsSync(file))
    .map((file) => ({ file, source: readFileSync(file, 'utf8') }))

const countByRuleAndFile = (findings: ReadonlyArray<Finding>): Counts => {
  const counts: Counts = {}
  for (const { rule, file } of findings) {
    counts[rule] ??= {}
    counts[rule][file] = (counts[rule][file] ?? 0) + 1
  }
  return counts
}

const countOf = (counts: Counts, rule: string, file: string) => counts[rule]?.[file] ?? 0

const lowered = (baseline: Counts, current: Counts): Counts =>
  Object.fromEntries(
    Object.entries(baseline).map(([rule, files]) => [
      rule,
      Object.fromEntries(
        Object.entries(files)
          .map(([file, count]) => [file, Math.min(count, countOf(current, rule, file))] as const)
          .filter(([, count]) => count > 0)
      )
    ])
  )

describe('findViolations', () => {
  const broken: ReadonlyArray<readonly [Rule, string]> = [
    ['comment', 'const a = 1 // one\n'],
    ['comment', '/* one */\nconst a = 1\n'],
    ['export-doc', 'export const a = 1\n'],
    ['export-doc', 'const a = 1\nexport { a }\n'],
    ['export-doc', 'const a = 1\nexport default a\n'],
    ['parallel-type', 'const A = Schema.Struct({})\ninterface A { b: string }\n'],
    ['parallel-type', 'const A = Schema.Struct({})\ninterface A { b: Node.Type }\n']
  ]
  for (const [rule, source] of broken) {
    it(`reports ${rule} for ${JSON.stringify(source)}`, () => {
      assert.deepStrictEqual(check(source), [rule])
    })
  }

  const allowed: ReadonlyArray<string> = [
    '/** Doc. */\nexport const a = 1\n',
    '/** Doc. */\nexport const A = 1\nexport type A = typeof A\n',
    '// @ts-expect-error -- boundary\nconst a = 1\n',
    'const A = Schema.Struct({})\ntype A = typeof A.Type\n',
    '/** Doc. */\nconst a = 1\nexport default a\n',
    '/** Doc. */\nconst a = 1\nexport { a }\n',
    'import { a } from "./a"\nexport { a }\n',
    'const url = import(/* @vite-ignore */ path)\n'
  ]
  for (const source of allowed) {
    it(`accepts ${JSON.stringify(source)}`, () => {
      assert.deepStrictEqual(check(source), [])
    })
  }

  it('checks a test file for comments only', () => {
    const source = '// one\nexport const a = 1\n'

    assert.deepStrictEqual(check(source, 'plugins/dia-example/example.test.ts'), ['comment'])
  })
})

describe('repo conventions', () => {
  it('breaks no convention beyond the recorded baseline, which only shrinks', {
    timeout: 30_000
  }, () => {
    const files = sources()
    const findings = files.flatMap(({ file, source }) => findViolations(file, source))
    const current = countByRuleAndFile(findings)
    let baseline: Counts = JSON.parse(readFileSync(BASELINE, 'utf8'))
    // @effect-diagnostics-next-line processEnv:off -- a test run flag, read outside any Effect.
    if (process.env.UPDATE_BASELINE === '1') {
      baseline = lowered(baseline, current)
      writeFileSync(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`)
    }

    const added = findings
      .filter(({ rule, file }) => countOf(current, rule, file) > countOf(baseline, rule, file))
      .map(({ rule, file, line }) => `${file}:${line} ${rule}: ${RULES[rule]}`)
    const fixed = Object.entries(baseline).flatMap(([rule, byFile]) =>
      Object.entries(byFile)
        .filter(([file, count]) => countOf(current, rule, file) < count)
        .map(([file]) => `${file} ${rule}`)
    )

    assert.deepStrictEqual(added, [], `New violations:\n${added.join('\n')}`)
    assert.deepStrictEqual(
      fixed,
      [],
      `Fixed violations: run UPDATE_BASELINE=1 pnpm test scripts/conventions and commit ${BASELINE}`
    )
  })
})
