import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultTheme, themeSchema } from '../shared/contracts.ts'
import {
  findOpaqueBounds,
  logoCoordsFromDrag,
  logoSizeFromCornerDrag,
  removeLogoBackgroundRgba,
} from '../shared/logo-bg.ts'
import {
  elementOffsetFromDrag,
  elementScaleFromCornerDrag,
  rectsOverlap,
  resetAllElements,
  resolveElements,
} from '../shared/template-layout.ts'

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
    Object.entries(defaultTheme).filter(([key]) => !key.startsWith('logo') && key !== 'elements' && key !== 'headerText' && key !== 'showQuestionCounter' && key !== 'questionTextOverride'),
  )
  const parsed = themeSchema.parse(legacyTheme)
  assert.equal(parsed.logoImage, '')
  assert.equal(parsed.logoRemoveBg, true)
  assert.equal(parsed.logoPosition, 'top-right')
  assert.equal(parsed.logoX, 100)
  assert.equal(parsed.logoY, 0)
  assert.equal(parsed.logoSize, 14)
  assert.equal(parsed.headerText, 'JAPANESE KANJI QUIZ')
  assert.equal(parsed.showQuestionCounter, true)
  assert.equal(parsed.questionTextOverride, '')
  assert.deepEqual(parsed.elements.kanji, { x: 0, y: 0, scale: 100, visible: true })

  const partial = themeSchema.parse({
    ...legacyTheme,
    elements: { kanji: { y: -12.5, scale: 135 } },
  })
  assert.deepEqual(partial.elements.kanji, { x: 0, y: -12.5, scale: 135, visible: true })
  assert.deepEqual(partial.elements.header, { x: 0, y: 0, scale: 100, visible: true })
})

test('logoCoordsFromDrag maps pointer positions accurately inside inset 3.5% safe frame', () => {
  // Stage width 1000 => inset 35 each side, safe width = 930
  // Stage height 1000 => inset 35 each side, safe height = 930
  const stage = { left: 100, top: 200, width: 1000, height: 1000 }
  const logoWidth = 130
  const logoHeight = 130
  // maxX = 800, maxY = 800

  // Clicking center of top-left logo box (center at safeLeft + 65, safeTop + 65) => 0%, 0%
  assert.deepEqual(
    logoCoordsFromDrag({
      stage,
      logoWidth,
      logoHeight,
      clientX: 100 + 35 + 65,
      clientY: 200 + 35 + 65,
    }),
    { logoX: 0, logoY: 0 },
  )

  // Center of safe frame => 50%, 50%
  assert.deepEqual(
    logoCoordsFromDrag({
      stage,
      logoWidth,
      logoHeight,
      clientX: 100 + 500,
      clientY: 200 + 500,
    }),
    { logoX: 50, logoY: 50 },
  )

  // Top-right corner with custom grab offset near bottom-left of logo box => 100%, 0%
  assert.deepEqual(
    logoCoordsFromDrag({
      stage,
      logoWidth,
      logoHeight,
      clientX: 100 + 35 + 800 + 20,
      clientY: 200 + 35 + 90,
      grabOffsetX: 20,
      grabOffsetY: 90,
    }),
    { logoX: 100, logoY: 0 },
  )

  // Out-of-bounds clamping to [0, 100]
  assert.deepEqual(
    logoCoordsFromDrag({
      stage,
      logoWidth,
      logoHeight,
      clientX: 0,
      clientY: 5000,
    }),
    { logoX: 0, logoY: 100 },
  )
})

test('logoSizeFromCornerDrag grows when pulling inward corner outward from logo center', () => {
  // Right-anchored logo (top-right): dragging bottom-left handle further left (dx < 0) enlarges logo
  assert.equal(
    logoSizeFromCornerDrag({
      startSize: 14,
      stageWidth: 500,
      dx: -46.5, // ~10% of safeWidth (465)
      dy: 0,
      logoX: 100,
      logoY: 0,
    }),
    24,
  )

  // Clamping min 6 and max 36
  assert.equal(
    logoSizeFromCornerDrag({
      startSize: 10,
      stageWidth: 500,
      dx: -300,
      dy: 0,
      logoX: 0,
      logoY: 0,
    }),
    6,
  )
  assert.equal(
    logoSizeFromCornerDrag({
      startSize: 30,
      stageWidth: 500,
      dx: 200,
      dy: 0,
      logoX: 0,
      logoY: 0,
    }),
    36,
  )
})

test('elementOffsetFromDrag, elementScaleFromCornerDrag, and rectsOverlap behave accurately', () => {
  // Dragging 10% right and -15% up on a 400x800 stage
  const moved = elementOffsetFromDrag({
    startX: 0,
    startY: 0,
    dxPx: 40,
    dyPx: -120,
    stageWidth: 400,
    stageHeight: 800,
  })
  assert.deepEqual(moved, { x: 10, y: -15, snappedX: false, snappedY: false })

  // Snaps cleanly to 0 when dragged close to center axis
  const snapped = elementOffsetFromDrag({
    startX: 5,
    startY: -4,
    dxPx: -18,
    dyPx: 30,
    stageWidth: 400,
    stageHeight: 800,
  })
  assert.equal(snapped.x, 0)
  assert.equal(snapped.y, 0)
  assert.equal(snapped.snappedX, true)
  assert.equal(snapped.snappedY, true)

  // Clamping [-60, 60]
  const clamped = elementOffsetFromDrag({
    startX: 50,
    startY: -50,
    dxPx: 200,
    dyPx: -200,
    stageWidth: 400,
    stageHeight: 800,
  })
  assert.equal(clamped.x, 60)
  assert.equal(clamped.y, -60)

  // Scale grows cleanly from corner drag and clamps [40, 220]
  assert.equal(
    elementScaleFromCornerDrag({ startScale: 100, dxPx: 50, dyPx: 10, boxWidth: 200, boxHeight: 100 }),
    125,
  )
  assert.equal(
    elementScaleFromCornerDrag({ startScale: 50, dxPx: -300, dyPx: 0, boxWidth: 200, boxHeight: 100 }),
    40,
  )
  assert.equal(
    elementScaleFromCornerDrag({ startScale: 190, dxPx: 200, dyPx: 0, boxWidth: 200, boxHeight: 100 }),
    220,
  )

  assert.equal(rectsOverlap({ x: 10, y: 10, width: 100, height: 50 }, { x: 80, y: 40, width: 100, height: 50 }), true)
  assert.equal(rectsOverlap({ x: 10, y: 10, width: 100, height: 50 }, { x: 120, y: 40, width: 100, height: 50 }), false)

  const defaults = resetAllElements()
  assert.deepEqual(resolveElements(undefined), defaults)
})
