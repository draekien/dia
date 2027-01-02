import { assert, describe, it } from '@effect/vitest'
import { Option } from 'effect'
import { parseGithubRemote } from './remote'

describe('parseGithubRemote', () => {
  const accepted: ReadonlyArray<readonly [string, string]> = [
    ['https://github.com/draekien/dia.git', 'draekien/dia'],
    ['https://github.com/draekien/dia', 'draekien/dia'],
    ['https://github.com/draekien/dia/', 'draekien/dia'],
    ['https://user:token@github.com/draekien/dia.git', 'draekien/dia'],
    ['ssh://git@github.com/draekien/dia.git', 'draekien/dia'],
    ['git@github.com:draekien/dia.git', 'draekien/dia'],
    ['git@github.com:draekien/dia', 'draekien/dia'],
    ['https://github.com/draekien/dia.js.git', 'draekien/dia.js'],
    ['https://GitHub.com/draekien/dia.git\n', 'draekien/dia']
  ]

  for (const [remote, expected] of accepted) {
    it(`reads ${JSON.stringify(remote)} as ${expected}`, () => {
      assert.deepStrictEqual(
        Option.map(parseGithubRemote(remote), ({ owner, repo }) => `${owner}/${repo}`),
        Option.some(expected)
      )
    })
  }

  const refused = [
    'https://github.example.com/acme/tools.git',
    'git@git.acme.test:acme/tools.git',
    'https://gitlab.com/acme/tools.git',
    'https://github.com/only-owner',
    '/srv/git/tools.git',
    '',
    'not a url'
  ]

  for (const remote of refused) {
    it(`reads ${JSON.stringify(remote)} as no repository`, () => {
      assert.isTrue(Option.isNone(parseGithubRemote(remote)))
    })
  }
})
