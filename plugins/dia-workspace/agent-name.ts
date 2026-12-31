import { AGENT_NAME_MAX_LENGTH, AgentName } from '@dia/plugin'
import { Effect, Option, Random, Schema } from 'effect'

/** The first words of generated agent names and worktree slugs. */
export const AGENT_NAME_ADJECTIVES = [
  'amber',
  'brave',
  'bright',
  'calm',
  'clever',
  'crimson',
  'dapper',
  'eager',
  'fuzzy',
  'gentle',
  'golden',
  'happy',
  'jolly',
  'keen',
  'lively',
  'lucky',
  'mellow',
  'nimble',
  'plucky',
  'quiet',
  'rapid',
  'shiny',
  'silver',
  'swift',
  'tidy',
  'witty'
] as const

/** The second words of generated agent names and worktree slugs. */
export const AGENT_NAME_NOUNS = [
  'otter',
  'falcon',
  'maple',
  'harbor',
  'comet',
  'willow',
  'ember',
  'pebble',
  'meadow',
  'lantern',
  'badger',
  'cedar',
  'ferret',
  'glacier',
  'heron',
  'jasper',
  'koala',
  'lynx',
  'marmot',
  'newt',
  'osprey',
  'panda',
  'quail',
  'raven',
  'sparrow',
  'thistle'
] as const

/**
 * An `adjective-noun` agent name (for example `brave-otter`) for a tab the user did not name.
 * Deterministic under a seeded `Random`. Not unique: two tabs can get the same name.
 */
export const generateAgentName: Effect.Effect<AgentName> = Effect.gen(function* () {
  const adjective = yield* Random.choice(AGENT_NAME_ADJECTIVES)
  const noun = yield* Random.choice(AGENT_NAME_NOUNS)
  return AgentName.make(`${adjective}-${noun}`)
})

/**
 * Whether `name` has the shape `generateAgentName` produces (`adjective-noun` from the two word
 * lists). Use it to tell a name dia gave a tab from one a user typed.
 */
export const isGeneratedAgentName = (name: string): boolean => {
  const [adjective, noun, ...rest] = name.split('-')
  return (
    rest.length === 0 &&
    adjective !== undefined &&
    noun !== undefined &&
    (AGENT_NAME_ADJECTIVES as ReadonlyArray<string>).includes(adjective) &&
    (AGENT_NAME_NOUNS as ReadonlyArray<string>).includes(noun)
  )
}

/**
 * The agent name a `dia/<name>` worktree branch carries, for example `brave-otter` from
 * `dia/brave-otter`. `None` when `branch` is absent, lacks the `dia/` prefix, or the rest is not a
 * valid {@link AgentName}.
 */
export const agentNameFromBranch = (branch: string | undefined): Option.Option<AgentName> =>
  branch?.startsWith('dia/') === true
    ? Schema.decodeUnknownOption(AgentName)(branch.slice('dia/'.length))
    : Option.none()

/**
 * The agent name for a conversation an agent harness titled `title`: on one line, trimmed and
 * cut to the longest {@link AgentName} without splitting a character. `None` when nothing is left.
 */
export const agentNameFromTitle = (title: string): Option.Option<AgentName> =>
  Schema.decodeUnknownOption(AgentName)(
    title
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, AGENT_NAME_MAX_LENGTH)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trim()
  )
