// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalVideo } from './local-video'

afterEach(cleanup)

const PATH = 'C:/repo/test-results/login/video.webm'

describe('LocalVideo', () => {
  it('loads the file through the dia-media scheme, paused with controls', () => {
    render(<LocalVideo path={PATH} size="inline" />)

    const video = screen.getByTitle<HTMLVideoElement>(PATH)

    expect(video.getAttribute('src')).toBe(
      'dia-media://file/?path=C%3A%2Frepo%2Ftest-results%2Flogin%2Fvideo.webm'
    )
    expect(video.controls).toBe(true)
    expect(video.autoplay).toBe(false)
  })

  it('is named by its alt text', () => {
    render(<LocalVideo path={PATH} alt="login flow" size="inline" />)

    expect(screen.getByLabelText('login flow').getAttribute('title')).toBe(PATH)
  })

  it('is named after the file when it has no alt text', () => {
    render(<LocalVideo path={PATH} alt="" size="panel" />)

    expect(screen.getByLabelText('video.webm')).toBeTruthy()
  })

  it('shows where the video was when it cannot be loaded', () => {
    const { container } = render(<LocalVideo path={PATH} size="inline" />)

    fireEvent.error(screen.getByTitle(PATH))

    expect(container.textContent).toBe(`Video no longer at ${PATH}`)
    expect(container.querySelector('video')).toBeNull()
  })
})
