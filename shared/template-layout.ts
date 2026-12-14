import type { ElementLayout, TemplateElementKey, TemplateElements, Theme } from './contracts.ts'
import { defaultElementLayout, defaultTemplateElements } from './contracts.ts'

export interface RectBox {
  x: number
  y: number
  width: number
  height: number
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function roundHalf(value: number) {
  return Math.round(value * 2) / 2
}

export function resolveElements(theme?: Partial<Pick<Theme, 'elements'>>): TemplateElements {
  const raw = theme?.elements
  return {
    header: { ...defaultElementLayout, ...raw?.header },
    question: { ...defaultElementLayout, ...raw?.question },
    countdown: { ...defaultElementLayout, ...raw?.countdown },
    kanji: { ...defaultElementLayout, ...raw?.kanji },
    options: { ...defaultElementLayout, ...raw?.options },
    footer: { ...defaultElementLayout, ...raw?.footer },
  }
}

export function resetAllElements(): TemplateElements {
  return {
    header: { ...defaultTemplateElements.header },
    question: { ...defaultTemplateElements.question },
    countdown: { ...defaultTemplateElements.countdown },
    kanji: { ...defaultTemplateElements.kanji },
    options: { ...defaultTemplateElements.options },
    footer: { ...defaultTemplateElements.footer },
  }
}

export function elementOffsetFromDrag(params: {
  startX: number
  startY: number
  dxPx: number
  dyPx: number
  stageWidth: number
  stageHeight: number
  snapThreshold?: number
}): { x: number; y: number; snappedX: boolean; snappedY: boolean } {
  const safeW = Math.max(1, params.stageWidth)
  const safeH = Math.max(1, params.stageHeight)
  const threshold = params.snapThreshold ?? 1.2
  const rawX = clamp(params.startX + (params.dxPx / safeW) * 100, -60, 60)
  const rawY = clamp(params.startY + (params.dyPx / safeH) * 100, -60, 60)
  const snappedX = Math.abs(rawX) <= threshold
  const snappedY = Math.abs(rawY) <= threshold
  return {
    x: snappedX ? 0 : roundHalf(rawX),
    y: snappedY ? 0 : roundHalf(rawY),
    snappedX,
    snappedY,
  }
}

export function elementScaleFromCornerDrag(params: {
  startScale: number
  dxPx: number
  dyPx: number
  boxWidth: number
  boxHeight: number
  minScale?: number
  maxScale?: number
}): number {
  const baseW = Math.max(24, params.boxWidth)
  const baseH = Math.max(20, params.boxHeight)
  const ratio = Math.abs(params.dxPx) / baseW >= Math.abs(params.dyPx) / baseH
    ? params.dxPx / baseW
    : params.dyPx / baseH
  const factor = Math.max(0.25, 1 + ratio)
  const next = Math.round(params.startScale * factor)
  return clamp(next, params.minScale ?? 40, params.maxScale ?? 220)
}

export function rectsOverlap(a: RectBox, b: RectBox, margin = 2): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false
  return !(
    a.x + a.width + margin <= b.x
    || a.x >= b.x + b.width + margin
    || a.y + a.height + margin <= b.y
    || a.y >= b.y + b.height + margin
  )
}

export function getElementMeta(key: TemplateElementKey): { label: string; hint: string } {
  switch (key) {
    case 'header': return { label: 'Tiêu đề & Số câu', hint: 'Chữ đầu trang và huy hiệu đếm câu' }
    case 'question': return { label: 'Câu hỏi', hint: 'Câu dẫn tiếng Nhật phía trên đồng hồ' }
    case 'countdown': return { label: 'Đồng hồ đếm ngược', hint: 'Thanh tiến trình và vòng số giây' }
    case 'kanji': return { label: 'Chữ Kanji', hint: 'Chữ Hán trung tâm hoặc nét viết' }
    case 'options': return { label: 'Khối đáp án', hint: 'Các thẻ lựa chọn A / B / C / D' }
    case 'footer': return { label: 'Nghĩa & Watermark', hint: 'Nghĩa tiếng Việt và nhãn thương hiệu cuối video' }
  }
}

export function isElementCustomized(el: ElementLayout): boolean {
  return el.x !== 0 || el.y !== 0 || el.scale !== 100 || !el.visible || Boolean(el.width) || Boolean(el.color) || Boolean(el.align)
}
