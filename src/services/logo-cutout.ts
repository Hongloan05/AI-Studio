import { findOpaqueBounds, removeLogoBackgroundRgba } from '../../shared/logo-bg'

const maxLogoEdge = 1024

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh logo.'))
    img.src = src
  })
}

async function readSourceAsImage(source: File | string): Promise<{ image: HTMLImageElement; cleanup?: () => void }> {
  if (typeof source === 'string') {
    return { image: await loadImage(source) }
  }
  const objectUrl = window.URL.createObjectURL(source)
  try {
    const image = await loadImage(objectUrl)
    return { image, cleanup: () => window.URL.revokeObjectURL(objectUrl) }
  } catch (error) {
    window.URL.revokeObjectURL(objectUrl)
    throw error
  }
}

function canvasToPngBase64(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Không thể xuất ảnh PNG cho logo.'))
        return
      }
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.onerror = () => reject(new Error('Không đọc được dữ liệu PNG logo.'))
      reader.readAsDataURL(blob)
    }, 'image/png')
  })
}

export async function processLogoImage(
  source: File | string,
  options: { removeBg: boolean; tolerance: number; removeInnerHoles: boolean },
): Promise<{ pngBase64: string }> {
  const { image, cleanup } = await readSourceAsImage(source)
  try {
    const rawW = image.naturalWidth || image.width
    const rawH = image.naturalHeight || image.height
    if (!rawW || !rawH) throw new Error('Ảnh logo không có kích thước hợp lệ.')
    const scale = Math.min(1, maxLogoEdge / Math.max(rawW, rawH))
    const width = Math.max(1, Math.round(rawW * scale))
    const height = Math.max(1, Math.round(rawH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý Canvas.')
    ctx.drawImage(image, 0, 0, width, height)

    if (!options.removeBg) {
      return { pngBase64: await canvasToPngBase64(canvas) }
    }

    const imgData = ctx.getImageData(0, 0, width, height)
    const processed = removeLogoBackgroundRgba(imgData.data, width, height, {
      tolerance: options.tolerance,
      removeInnerHoles: options.removeInnerHoles,
    })
    ctx.putImageData(new ImageData(new Uint8ClampedArray(processed), width, height), 0, 0)

    const bounds = findOpaqueBounds(processed, width, height)
    if (!bounds || (bounds.x === 0 && bounds.y === 0 && bounds.width === width && bounds.height === height)) {
      return { pngBase64: await canvasToPngBase64(canvas) }
    }

    const cropped = document.createElement('canvas')
    cropped.width = bounds.width
    cropped.height = bounds.height
    const croppedCtx = cropped.getContext('2d')
    if (!croppedCtx) return { pngBase64: await canvasToPngBase64(canvas) }
    croppedCtx.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
    return { pngBase64: await canvasToPngBase64(cropped) }
  } finally {
    cleanup?.()
  }
}
