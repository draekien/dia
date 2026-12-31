import type { ContextUsage } from '@dia-plugin/dia-agent-adapters/session'
import { AMBER_FULL, fractionColor, RED, RED_WITHOUT_THRESHOLD } from './meter-color'
import { approximateTokens, exactTokens } from './token-count'

/** The share of the context window `usage` fills, from 0 to 1. */
export const contextFraction = (usage: ContextUsage): number =>
  usage.maxTokens === 0 ? 0 : Math.min(1, usage.totalTokens / usage.maxTokens)

const redEnd = (usage: ContextUsage): number =>
  usage.autoCompactThreshold === undefined || usage.maxTokens === 0
    ? RED_WITHOUT_THRESHOLD
    : usage.autoCompactThreshold / usage.maxTokens

/**
 * The CSS colour of the context meter for `usage`. It is neutral up to 50%, blends to amber at
 * 75%, then to red at the auto-compact threshold (90% when `usage` has none), and stays red from
 * there. `compactFailed` makes it red at any usage. Use the result as a CSS `color` or `stroke`.
 */
export const contextColor = (usage: ContextUsage, compactFailed: boolean): string =>
  compactFailed ? RED : fractionColor(contextFraction(usage), redEnd(usage))

/**
 * Whether `usage` warrants a warning: the context is full amber (75%) or more, or the last
 * compaction failed (`compactFailed`). Use it to decide whether to warn while the meter is hidden.
 */
export const contextNeedsAttention = (usage: ContextUsage, compactFailed: boolean): boolean =>
  compactFailed || contextFraction(usage) >= AMBER_FULL

/** The whole percentage of the context window `usage` fills, for example `88`. */
export const contextPercent = (usage: ContextUsage): number =>
  Math.round(contextFraction(usage) * 100)

/** The token line for `usage`, rounded to thousands, for example `~176k of ~200k tokens`. */
export const contextTokensLine = (usage: ContextUsage): string =>
  `${approximateTokens(usage.totalTokens)} of ${approximateTokens(usage.maxTokens)} tokens`

/** The token line for `usage` in full, for example `176,000 of 200,000 tokens`. */
export const contextTokensExact = (usage: ContextUsage): string =>
  `${usage.totalTokens.toLocaleString('en-US')} of ${exactTokens(usage.maxTokens)}`
