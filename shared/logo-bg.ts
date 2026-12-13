export interface LogoBackgroundOptions {
  tolerance?: number
  removeInnerHoles?: boolean
}

function colorDistance(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) {
  const dr = r1 - r2
  const dg = g1 - g2
  const db = b1 - b2
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function detectBackgroundColor(data: Uint8ClampedArray, width: number, height: number) {
  let transparentPerimeter = 0
  let totalPerimeter = 0
  const buckets = new Map<number, { count: number; sumR: number; sumG: number; sumB: number }>()

  const sample = (x: number, y: number) => {
    totalPerimeter++
    const offset = (y * width + x) * 4
    const a = data[offset + 3]
    if (a < 128) {
      transparentPerimeter++
      return
    }
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const entry = buckets.get(key)
    if (entry) {
      entry.count++
      entry.sumR += r
      entry.sumG += g
      entry.sumB += b
    } else {
      buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b })
    }
  }

  for (let x = 0; x < width; x++) {
    sample(x, 0)
    if (height > 1) sample(x, height - 1)
  }
  for (let y = 1; y < height - 1; y++) {
    sample(0, y)
    if (width > 1) sample(width - 1, y)
  }

  if (totalPerimeter > 0 && transparentPerimeter / totalPerimeter >= 0.45) {
    return null
  }

  let best: { count: number; sumR: number; sumG: number; sumB: number } | undefined
  for (const bucket of buckets.values()) {
    if (!best || bucket.count > best.count) best = bucket
  }
  if (!best || best.count === 0) return null

  return {
    r: best.sumR / best.count,
    g: best.sumG / best.count,
    b: best.sumB / best.count,
  }
}

export function removeLogoBackgroundRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: LogoBackgroundOptions = {},
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(rgba)
  if (width <= 0 || height <= 0) return output

  const bg = detectBackgroundColor(output, width, height)
  if (!bg) return output

  const tolerance = Math.max(8, (options.tolerance ?? 32) * 1.45)
  const gradientSlack = tolerance * 1.5
  const neighborSlack = tolerance * 0.65
  const total = width * height
  const bgMask = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0

  const trySeed = (index: number) => {
    if (bgMask[index]) return
    const off = index * 4
    const a = output[off + 3]
    if (a < 16) {
      bgMask[index] = 1
      queue[tail++] = index
      return
    }
    if (colorDistance(output[off], output[off + 1], output[off + 2], bg.r, bg.g, bg.b) <= tolerance) {
      bgMask[index] = 1
      queue[tail++] = index
    }
  }

  for (let x = 0; x < width; x++) {
    trySeed(x)
    if (height > 1) trySeed((height - 1) * width + x)
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(y * width)
    if (width > 1) trySeed(y * width + width - 1)
  }

  if (tail === 0) return output

  while (head < tail) {
    const idx = queue[head++]
    const x = idx % width
    const y = (idx - x) / width
    const baseOff = idx * 4
    const br = output[baseOff]
    const bgc = output[baseOff + 1]
    const bb = output[baseOff + 2]

    const visit = (nx: number, ny: number) => {
      const nIdx = ny * width + nx
      if (bgMask[nIdx]) return
      const nOff = nIdx * 4
      const na = output[nOff + 3]
      if (na < 16) {
        bgMask[nIdx] = 1
        queue[tail++] = nIdx
        return
      }
      const distBg = colorDistance(output[nOff], output[nOff + 1], output[nOff + 2], bg.r, bg.g, bg.b)
      if (distBg <= tolerance) {
        bgMask[nIdx] = 1
        queue[tail++] = nIdx
        return
      }
      const distNeighbor = colorDistance(output[nOff], output[nOff + 1], output[nOff + 2], br, bgc, bb)
      if (distBg <= gradientSlack && distNeighbor <= neighborSlack) {
        bgMask[nIdx] = 1
        queue[tail++] = nIdx
      }
    }

    if (x > 0) visit(x - 1, y)
    if (x + 1 < width) visit(x + 1, y)
    if (y > 0) visit(x, y - 1)
    if (y + 1 < height) visit(x, y + 1)
  }

  if (options.removeInnerHoles) {
    const innerTolerance = Math.max(8, tolerance * 0.72)
    for (let i = 0; i < total; i++) {
      if (bgMask[i]) continue
      const off = i * 4
      if (colorDistance(output[off], output[off + 1], output[off + 2], bg.r, bg.g, bg.b) <= innerTolerance) {
        bgMask[i] = 1
      }
    }
  }

  // Clear background pixels cleanly.
  for (let i = 0; i < total; i++) {
    if (bgMask[i]) output[i * 4 + 3] = 0
  }

  // Feather & decontaminate anti-aliased boundary pixels touching removed background.
  const featherLow = tolerance * 0.7
  const featherHigh = tolerance * 1.9
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (bgMask[idx]) continue
      const off = idx * 4
      const alpha = output[off + 3]
      if (alpha === 0) continue

      const touchesBg = (x > 0 && bgMask[idx - 1])
        || (x + 1 < width && bgMask[idx + 1])
        || (y > 0 && bgMask[idx - width])
        || (y + 1 < height && bgMask[idx + width])
      if (!touchesBg) continue

      const r = output[off]
      const g = output[off + 1]
      const b = output[off + 2]
      const dist = colorDistance(r, g, b, bg.r, bg.g, bg.b)
      if (dist >= featherHigh) continue

      const factor = Math.min(1, Math.max(0.08, (dist - featherLow) / Math.max(1, featherHigh - featherLow)))
      output[off + 3] = Math.round(alpha * factor)
      if (factor > 0.12 && factor < 0.96) {
        output[off] = Math.min(255, Math.max(0, Math.round((r - bg.r * (1 - factor)) / factor)))
        output[off + 1] = Math.min(255, Math.max(0, Math.round((g - bg.g * (1 - factor)) / factor)))
        output[off + 2] = Math.min(255, Math.max(0, Math.round((b - bg.b * (1 - factor)) / factor)))
      }
    }
  }

  return output
}

export function findOpaqueBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 8,
  padding = 2,
): { x: number; y: number; width: number; height: number } | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) return null
  const x = Math.max(0, minX - padding)
  const y = Math.max(0, minY - padding)
  const right = Math.min(width, maxX + 1 + padding)
  const bottom = Math.min(height, maxY + 1 + padding)
  return { x, y, width: right - x, height: bottom - y }
}

export const LOGO_SAFE_INSET_RATIO = 0.035

export interface StageRect {
  left: number
  top: number
  width: number
  height: number
}

export interface LogoDragParams {
  stage: StageRect
  logoWidth: number
  logoHeight: number
  clientX: number
  clientY: number
  grabOffsetX?: number
  grabOffsetY?: number
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

/** Converts pointer coordinates inside a 9:16 stage into percentages matching CSS inset 3.5% + translate(-X%, -Y%). */
export function logoCoordsFromDrag({
  stage,
  logoWidth,
  logoHeight,
  clientX,
  clientY,
  grabOffsetX = logoWidth / 2,
  grabOffsetY = logoHeight / 2,
}: LogoDragParams): { logoX: number; logoY: number } {
  const safeLeft = stage.left + stage.width * LOGO_SAFE_INSET_RATIO
  const safeTop = stage.top + stage.height * LOGO_SAFE_INSET_RATIO
  const safeWidth = stage.width * (1 - LOGO_SAFE_INSET_RATIO * 2)
  const safeHeight = stage.height * (1 - LOGO_SAFE_INSET_RATIO * 2)

  const maxX = Math.max(1, safeWidth - logoWidth)
  const maxY = Math.max(1, safeHeight - logoHeight)

  const relX = clientX - grabOffsetX - safeLeft
  const relY = clientY - grabOffsetY - safeTop

  return {
    logoX: Math.round(clamp(relX / maxX, 0, 1) * 100),
    logoY: Math.round(clamp(relY / maxY, 0, 1) * 100),
  }
}

/** Computes updated logo width percentage (6..36) when dragging the inward corner resize handle. */
export function logoSizeFromCornerDrag(params: {
  startSize: number
  stageWidth: number
  dx: number
  dy: number
  logoX: number
  logoY: number
  minSize?: number
  maxSize?: number
}): number {
  const safeWidth = Math.max(1, params.stageWidth * (1 - LOGO_SAFE_INSET_RATIO * 2))
  const signX = params.logoX > 50 ? -1 : 1
  const signY = params.logoY > 50 ? -1 : 1
  const dominantDelta = Math.abs(params.dx) >= Math.abs(params.dy) ? params.dx * signX : params.dy * signY
  const next = Math.round(params.startSize + (dominantDelta / safeWidth) * 100)
  return clamp(next, params.minSize ?? 6, params.maxSize ?? 36)
}

