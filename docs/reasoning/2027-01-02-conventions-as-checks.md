# Which written coding rules can be checked, and which cannot

## Context

The rules in `CLAUDE.md`, `src/renderer/CLAUDE.md` and `.claude/rules/` were audited to replace text with checks. Violations in the repo showed that text alone had not held them: 58 comments and 68 undocumented exports.

## Findings

- A rule that matches one syntax node goes in a Biome plugin under `biome-plugins/`, so the editor and `pnpm lint` report it. A rule that reads comments or compares statements goes in `scripts/conventions.ts`. Existing violations are counted per file in `scripts/conventions-baseline.json`, and `UPDATE_BASELINE=1` can only lower a count.
- "Construct tagged values with `.make`" is not checked. A syntax check cannot tell a schema's `{ _tag: 'Loading' }` from a local union's with the same tag, and TypeScript 7.0 has no compiler API to resolve the type. All sampled matches were false positives.
- `pnpm typecheck` already rejects `Date.now()` (Effect `globalDate` diagnostics) and DOM use in `src/shared`, but it accepted `import 'electron'` there. `biome.json` now rejects that import.
- `claude -p --setting-sources project` still loads the user's `~/.claude/CLAUDE.md`. A comparison of instruction files needs `claudeMdExcludes` in `--settings`, or the user's rules are present in every arm.
- A nested `CLAUDE.md` loads only when an agent reads, writes or edits a file under its folder. The UI rules were in `src/renderer/` while most `.tsx` files are under `plugins/`, so they are now `.claude/rules/ui.md` with `paths` covering both. This added about 21% input tokens on two UI tasks.

- In a GritQL plugin, Biome treats a regex capture group as a variable and the plugin reports nothing but an `info`: use `(?:...)`. A one-argument snippet such as `Effect.delay($d)` also matches two-argument calls, so list the two-argument snippets first.

## Consequences

Add a rule to `CLAUDE.md` only when no compiler diagnostic, lint or test can state it. Put the instruction in the failure message of the check.
