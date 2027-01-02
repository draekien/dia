// @effect-diagnostics-next-line nodeBuiltinImport:off -- runs in the vitest config, before any test or Effect runtime.
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- runs in the vitest config, before any test or Effect runtime.
import { delimiter, join } from 'node:path'

const CLAUDE_BINARIES = ['claude', 'claude.exe', 'claude.cmd']

/**
 * Removes the developer's Claude install from `env`, so a test run resolves what CI resolves: no
 * `claude` on `PATH`, no Claude configuration directory and no API credentials. The home directory
 * is left as it is. Call it once, before test workers start.
 */
export const isolateFromClaude = (env: NodeJS.ProcessEnv): void => {
  env.CLAUDE_CONFIG_DIR = join(tmpdir(), 'dia-test-no-claude-config')
  env.PATH = (env.PATH ?? '')
    .split(delimiter)
    .filter((directory) => !CLAUDE_BINARIES.some((name) => existsSync(join(directory, name))))
    .join(delimiter)
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  delete env.CLAUDE_CODE_OAUTH_TOKEN
}
