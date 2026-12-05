// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalImage } from './local-image'

afterEach(cleanup)

const PATH = 'C:/shots/login.png'

describe('LocalImage', () => {
  it('loads the file through the dia-image scheme', () => {
    render(<LocalImage path={PATH} size="thumbnail" />)

    expect(screen.getByRole('img').getAttribute('src')).toBe(
      'dia-image://file/?path=C%3A%2Fshots%2Flogin.png'
    )
  })

  it('names its button after the file when it has no alt text', () => {
    render(<LocalImage path={PATH} size="thumbnail" />)

    expect(screen.getByRole('button', { name: 'Open login.png' })).toBeTruthy()
  })

  it('opens a dialog titled with the path on click', () => {
    render(<LocalImage path={PATH} alt="login screen" size="inline" />)

    fireEvent.click(screen.getByRole('button', { name: 'Open login screen' }))

    expect(screen.getByRole('dialog').textContent).toContain(PATH)
  })

  it('shows where the image was when it cannot be loaded', () => {
    const { container } = render(<LocalImage path={PATH} size="thumbnail" />)

    fireEvent.error(screen.getByRole('img'))

    expect(container.textContent).toBe(`Image no longer at ${PATH}`)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
