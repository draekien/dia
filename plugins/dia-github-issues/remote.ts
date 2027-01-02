import { Option } from 'effect'

/** A repository on github.com. */
export interface GithubRepository {
  readonly owner: string
  readonly repo: string
}

const HTTPS =
  /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/
const SCP = /^[^@/\s]+@([^:/\s]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/

/**
 * Reads the repository from a git remote URL in the `https://`, `ssh://` or `git@host:owner/repo`
 * form. Returns none for any other URL and for a host other than `github.com`, including GitHub
 * Enterprise hosts.
 */
export const parseGithubRemote = (remote: string): Option.Option<GithubRepository> => {
  const match = HTTPS.exec(remote.trim()) ?? SCP.exec(remote.trim())
  if (match === null) return Option.none()
  const [, host, owner, repo] = match
  if (host?.toLowerCase() !== 'github.com' || owner === undefined || repo === undefined) {
    return Option.none()
  }
  return Option.some({ owner, repo })
}
