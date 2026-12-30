import type * as React from 'react'

/**
 * How many hues a seed's art uses: one for most seeds, two for 1 in 8, three for 1 in 256.
 */
export type ArtTier = 'single' | 'dual' | 'shiny'

/**
 * The hue custom properties the `art-*` colour tokens read, in degrees.
 */
export type ArtStyle = React.CSSProperties &
  Readonly<{
    '--art-hue-1': string
    '--art-hue-2': string
    '--art-hue-3': string
  }>

/**
 * A seed's tier and the style to set on the element marked `data-art`.
 */
export type ArtPalette = Readonly<{ tier: ArtTier; style: ArtStyle }>

/**
 * The tone token a shape fills with: `art-tone-1`, `art-tone-2` or `art-tone-3`.
 */
export type ArtTone = 1 | 2 | 3

type Ridge = Readonly<{ d: string; tone: ArtTone; shift: Readonly<{ x: number; y: number }> }>
type Dot = Readonly<{ cx: number; cy: number; r: number; tone: ArtTone }>
type Line = Readonly<{ d: string; tone: ArtTone }>

/**
 * A seed's cover: its palette and one pattern's shapes in a 300×100 viewBox.
 * Hills ridges run 16 units past each side and 12 units below, so a ridge shifted by its `shift` still covers the edge.
 */
export type ArtCover = ArtPalette &
  (
    | Readonly<{ pattern: 'hills'; ridges: ReadonlyArray<Ridge> }>
    | Readonly<{ pattern: 'contours'; rings: ReadonlyArray<string> }>
    | Readonly<{ pattern: 'dots'; dots: ReadonlyArray<Dot> }>
    | Readonly<{ pattern: 'waves'; lines: ReadonlyArray<Line>; wavelength: number }>
  )

type Random = () => number

function hash(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

function random(seed: string): Random {
  let state = hash(seed)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const round = (value: number): number => Math.round(value * 10) / 10

const pastYellow = (hue: number): number => (hue >= 75 && hue <= 115 ? hue + 41 : hue)

function palette(next: Random): ArtPalette {
  const drawn = Math.floor(next() * 319)
  const hue = drawn < 75 ? drawn : drawn + 41
  const roll = next()
  const tier: ArtTier = roll < 1 / 256 ? 'shiny' : roll < 1 / 256 + 1 / 8 ? 'dual' : 'single'
  const steps = { single: [0, 0, 0], dual: [0, 0, 60], shiny: [0, 60, 120] }[tier]
  const [a, b, c] = steps.map((step) => String(pastYellow((hue + step) % 360)))
  return { tier, style: { '--art-hue-1': a, '--art-hue-2': b, '--art-hue-3': c } }
}

const layers = [
  { y: 55, tone: 1, shift: { x: 12, y: 6 } },
  { y: 72, tone: 2, shift: { x: 7, y: 4 } },
  { y: 88, tone: 3, shift: { x: 3, y: 2 } }
] as const

function hills(next: Random): ReadonlyArray<Ridge> {
  const jitter = () => round((next() - 0.5) * 24)
  return layers.map(({ y, tone, shift }) => ({
    tone,
    shift,
    d: `M-16 ${y + jitter()} C${70 + jitter()} ${y - 18 + jitter()} ${130 + jitter()} ${y + 12 + jitter()} ${190 + jitter()} ${y - 6 + jitter()} S270 ${y - 14 + jitter()} 316 ${y + jitter()} V112H-16Z`
  }))
}

function contours(next: Random): ReadonlyArray<string> {
  const px = 60 + next() * 180
  const py = 30 + next() * 45
  return Array.from({ length: 11 }, (_, index) => {
    const i = index + 1
    const points = Array.from({ length: 32 }, (_, step) => {
      const t = (step / 32) * Math.PI * 2
      const wobble = 1 + 0.13 * Math.sin(3 * t + 0.6 * i)
      return `${round(px + Math.cos(t) * i * 21 * wobble)} ${round(py + Math.sin(t) * i * 12.5 * wobble)}`
    })
    return `M${points.join('L')}Z`
  })
}

function dots(next: Random): ReadonlyArray<Dot> {
  const focusX = next() > 0.5 ? 300 : 0
  const focusY = 60 + next() * 80
  const drawn: Dot[] = []
  for (let cx = 9; cx < 300; cx += 16) {
    for (let cy = 9; cy < 100; cy += 16) {
      const t = 1 - Math.hypot(cx - focusX, cy - focusY) / 320
      const r = round(t * 5)
      if (r > 0) drawn.push({ cx, cy, r, tone: t > 0.6 ? 3 : t > 0.35 ? 2 : 1 })
    }
  }
  return drawn
}

function waves(next: Random): { lines: ReadonlyArray<Line>; wavelength: number } {
  const frequency = 0.025 + next() * 0.015
  const phase = next() * Math.PI * 2
  const wavelength = round((Math.PI * 2) / frequency)
  const lines = Array.from({ length: 9 }, (_, j) => {
    const base = 10 + j * 10
    const points = Array.from({ length: Math.ceil((300 + wavelength) / 8) + 1 }, (_, k) => {
      const x = k * 8
      return `${x} ${round(base + 7 * Math.sin(x * frequency + phase + j * 0.4))}`
    })
    const tone: ArtTone = j < 3 ? 1 : j < 6 ? 2 : 3
    return { tone, d: `M${points.join('L')}` }
  })
  return { lines, wavelength }
}

/**
 * Draws a seed's palette. The same seed returns the same palette on the server and the client.
 * Pass a stable id where one exists; a username or email also works.
 */
export function artPalette(seed: string): ArtPalette {
  return palette(random(seed))
}

/**
 * Draws a seed's cover, in the same palette `artPalette` returns for that seed.
 */
export function artCover(seed: string): ArtCover {
  const next = random(seed)
  const art = palette(next)
  switch (Math.floor(next() * 4)) {
    case 0:
      return { ...art, pattern: 'hills', ridges: hills(next) }
    case 1:
      return { ...art, pattern: 'contours', rings: contours(next) }
    case 2:
      return { ...art, pattern: 'dots', dots: dots(next) }
    default:
      return { ...art, pattern: 'waves', ...waves(next) }
  }
}
