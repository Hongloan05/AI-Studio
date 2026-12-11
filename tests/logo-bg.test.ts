import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultTheme, themeSchema } from '../shared/contracts.ts'
import { findOpaqueBounds, removeLogoBackgroundRgba } from '../shared/logo-bg.ts'

function fillRect(buf: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, rgba: [number, number, number, number]) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const off = (y * w + x) * 4
      buf[off] = rgba[0]
      buf[off + 1] = rgba[1]
      buf[off + 2] = rgba[2]
      buf[off + 3] = rgba[3]
    }
  }
}

test('removeLogoBackgroundRgba erases outer solid background while preserving inner enclosed details by default', () => {
  const w = 12
  const h = 12
  const src = new Uint8ClampedArray(w * h * 4)
  // Solid white background
  fillRect(src, w, 0, 0, w - 1, h - 1, [255, 255, 255, 255])
  // Dark purple ring
  fillRect(src, w, 3, 3, 8, 8, [70, 45, 130, 255])
  // Enclosed white hole inside the ring
  fillRect(src, w, 5, 5, 6, 6, [255, 255, 255, 255])

  const defaultCut = removeLogoBackgroundRgba(src, w, h)
  // Outer corner becomes transparent
  assert.equal(defaultCut[3], 0)
  // Ring pixel stays opaque
  assert.equal(defaultCut[(3 * w + 3) * 4 + 3], 255)
  // Enclosed white inner detail stays opaque by default
  assert.equal(defaultCut[(5 * w + 5) * 4 + 3], 255)

  const cutWithHoles = removeLogoBackgroundRgba(src, w, h, { removeInnerHoles: true })
  assert.equal(cutWithHoles[(5 * w + 5) * 4 + 3], 0)
  assert.equal(cutWithHoles[(3 * w + 3) * 4 + 3], 255)

  const bounds = findOpaqueBounds(cutWithHoles, w, h, 8, 0)
  assert.deepEqual(bounds, { x: 3, y: 3, width: 6, height: 6 })
})

test('removeLogoBackgroundRgba preserves already transparent logos', () => {
  const w = 8
  const h = 8
  const src = new Uint8ClampedArray(w * h * 4)
  // Transparent outer border, white opaque icon center
  fillRect(src, w, 2, 2, 5, 5, [255, 255, 255, 255])

  const out = removeLogoBackgroundRgba(src, w, h)
  assert.equal(out[3], 0)
  assert.equal(out[(3 * w + 3) * 4 + 3], 255)
})

test('themeSchema fills default logo settings for older saved themes', () => {
  const legacyTheme = Object.fromEntries(
    Object.entries(defaultTheme).filter(([key]) => !key.startsWith('logo')),
  )
  const parsed = themeSchema.parse(legacyTheme)
  assert.equal(parsed.logoImage, '')
  assert.equal(parsed.logoRemoveBg, true)
  assert.equal(parsed.logoPosition, 'top-right')
  assert.equal(parsed.logoX, 100)
  assert.equal(parsed.logoY, 0)
  assert.equal(parsed.logoSize, 14)
})
