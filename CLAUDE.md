# dia

dia is a personal desktop application — a self-built alternative to Claude Desktop — that drives the user's local Claude installation via the Anthropic TypeScript Agent SDK.

@AGENTS.md

## Architecture decisions

**Before proposing or changing anything architectural (process model, framework, build tooling, styling, repo layout), read the ADRs in `docs/adr/`** (index: `docs/adr/README.md`). Do not contradict an accepted ADR without first raising the conflict with the user; if they agree to change course, write a new ADR or supersede the old one.

Record each new significant architecture decision as an ADR from `docs/adr/template.md`, named `NNNN-short-title.md`, and add it to the index.

## Reasoning log

`docs/reasoning/` holds non-obvious findings smaller than an ADR: a bug's root cause, a library quirk, a rejected approach and why. **Check the index `docs/REASONING.md` before starting work in an area that has caused problems before.**

Record a finding that took real effort to establish, or that a future session would otherwise get wrong, as a new entry from `docs/reasoning/template.md`, named `YYYY-MM-DD-short-slug.md`, and add it to the index. Do not record routine implementation notes.

Keep every entry consistent with the current code. An out-of-date entry is worse than no entry.

## Writing agent docs

`CLAUDE.md`, `AGENTS.md`, `.claude/rules/**` and `docs/**` state each rule literally (no metaphor, simile or idiom), once, in the most specific document it applies to. Do not restate what `package.json` or a config file already says.

## Reference docs

- `docs/llms/electron-vite.txt` — an [llms.txt](https://llmstxt.org/#proposal) index of the electron-vite guide (build tool chosen in ADR-0004). Consult it before making electron-vite config, dev/HMR, build, or packaging changes.
- `docs/llms/agent-sdk.txt` — an [llms.txt](https://llmstxt.org/#proposal) index of the Claude Agent SDK docs, linking the full TypeScript/Python API reference. **Read it first for any Agent SDK question or task** (sessions, permissions, hooks, MCP, subagents), whether answering, debugging or writing code, before general Claude API knowledge, a skill, or a subagent.
- `docs/glossary.md` — dia's vocabulary (thread, draft, run, routine, agent definition). Use these terms in code, UI copy and docs.
- `.repos/` in the main checkout (the parent of `git rev-parse --path-format=absolute --git-common-dir`; a worktree has no `.repos/` of its own) holds git-ignored clones of reference projects. **Before putting a design question to the user, search these clones for how they solve it, and cite the files you found in the question.**

  | Clone | Origin | Read it for |
  | --- | --- | --- |
  | `cordis` | `cordiverse/cordis` | the plugin and service model dia's plugin registry follows: `ctx.provide`, `inject`, `ctx.inject(deps, cb)` |
  | `deepseek-harness` | `deepseek-ai/deepseek-harness` | an agent harness built on cordis: client plugins, slots, main-area panels, plugin RPC (Typert) |
  | `paperclip` | `paperclipai/paperclip` | an app that runs a company of AI agents: agent roster, hiring, org chart, plugin pages |
  | `t3code` | `pingdotgg/t3code` | an Electron agent GUI on `effect/rpc` over a local WebSocket (compared in ADR-0022) |
  | `effect`, `effect-v3` | `Effect-TS/effect` (`main`, `v3`) | Effect v4 source and migration guides, and v3 for old semantics |

## Coding

- Do not write inline comments, including ones that explain why. Comment only public API surfaces.
- Give every module export a JSDoc stating its purpose and how to consume it (inputs, outputs, preconditions), not how it works.
- `pnpm typecheck`, `pnpm lint` and `pnpm test` enforce further conventions, and each failure message states the fix.

### Effect TS

This repository uses Effect v4. Before writing any Effect code, first read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required. For APIs the guide does not cover, search `node_modules/effect/src`.

- A recursive schema needs `export interface X extends Schema.Schema.Type<typeof XSchema> {}`, with the schema constant and its `Schema.suspend` thunk annotated `Schema.Codec<X>`: in v4 `Schema.Schema<X>` carries no encoding.
- Construct tagged values via the schema's `.make({...})` constructor (it auto-fills `_tag`), never hand-written `{ _tag: ... }` literals. An anonymous `Schema.TaggedStruct` inline in a `Schema.Union` has no `.make` — extract it to a named export first.
- Avoid excessive nesting from chained `.pipe`/`Effect.andThen` callbacks (see [effect.website/docs/code-style/do](https://effect.website/docs/code-style/do/)). Prefer `Effect.gen` for sequential logic. Reach for the Do-simulation (`Effect.Do`/`Effect.bind`/`Effect.let`) only where `Effect.gen` doesn't fit.

- An RPC wrapper field must not reuse a name a command payload already has. Add a test that the payload's own field reaches the handler unchanged.

### Mandatory skill invocation

Before writing or editing any code matching a trigger below, invoke the listed skill via the Skill tool FIRST — before any other response, plan, or edit for that task. If a task matches more than one trigger, invoke all matching skills before starting. Do not skip a trigger because the change "looks small" or "is just a one-liner."

| Trigger                                                                                                                   | Required skill                               |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Creating a new service or module                                                                                          | `module-design`           |
| Writing or updating any test file                                                                                         | `testing-principles` |

UI triggers (UI/UX work, shadcn/ui components) are in `.claude/rules/ui.md`.

If you realize partway through a task that a trigger applies and you skipped the skill, stop, invoke the skill, and reconcile your work against its guidance before continuing.

## Workflow

- Run a task from request to merged PR with `/deliver`.
- Commit every file under `.impeccable/` that `.gitignore` does not ignore. Keep `.gitignore`'s `impeccable-ignore` block identical to [impeccable's list](https://github.com/pbakaus/impeccable#project-files-and-git).
- Raise every PR through the `raise-pr` skill. Launch and drive the app for a manual check through the `verify-in-app` skill.
- When reviewing a change, read REVIEW.md and apply its rules.
