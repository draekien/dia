// @vitest-environment jsdom

import type { TokenUsage } from '@dia-plugin/dia-agent-adapters/session'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { followed, RUN } from './usage.fake'
import { TokensRow } from './usage-card'

afterEach(cleanup)

const total: TokenUsage = {
  inputTokens: 620_000,
  outputTokens: 773,
  cacheReadTokens: 0,
  cacheWriteTokens: 0
}

describe('TokensRow', () => {
  it('shows the exact tokens of the main agent loop on a Tokens line', async () => {
    render(<TokensRow runId={RUN} usageAtoms={followed({ turns: [], total })} />)

    const label = await screen.findByRole('term')

    expect([label.textContent, label.nextElementSibling?.textContent]).toEqual([
      'Tokens',
      '620,773 tokens'
    ])
  })

  it('renders nothing once the run is known to have used no tokens', async () => {
    const none: TokenUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0
    }
    render(
      <>
        <div data-testid="empty-row">
          <TokensRow runId={RUN} usageAtoms={followed({ turns: [], total: none })} />
        </div>
        <TokensRow runId={RUN} usageAtoms={followed({ turns: [], total })} />
      </>
    )

    await screen.findByText('620,773 tokens')

    expect(screen.getByTestId('empty-row').childNodes).toHaveLength(0)
  })
})
