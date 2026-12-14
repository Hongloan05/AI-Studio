import {constants} from 'node:fs'
import {copyFile, link, lstat, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import http from 'node:http'
import {availableParallelism} from 'node:os'
import path from 'node:path'
import {renderFrames, makeCancelSignal} from '@remotion/renderer'
import type {HeadlessBrowser} from '@remotion/renderer'
import type {VideoConfig} from 'remotion/no-react'
import type {Scene, VideoProps} from '../../shared/contracts.ts'
import {dataDirectory, origin, rootDirectory} from '../core.ts'
import {runFfmpeg} from './ffmpeg.ts'
import {shouldRenderSparseVideo} from './sparse-video.ts'

export type CountdownRect = {
  x: number
  y: number
  width: number
  height: number
}

export type CountdownLayout = {
  sceneIndex: number
  box: CountdownRect
  bar: (CountdownRect & {radius: number}) | null
  ring: CountdownRect
  fontSize: number
  fontWeight: string
}

interface FastRenderOptions {
  composition: VideoConfig
  serveUrl: string
  browser: HeadlessBrowser
  inputProps: VideoProps
  signal: AbortSignal
  onProgress: (progress: number) => void
  outputLocation: string
  temporaryDirectory: string
}

export function shouldRenderFastVideo(video: VideoProps) {
  if (!video.scenes.length || video.config.fps < 12 || !shouldRenderSparseVideo(video)) return false
  if ((video.config.theme as {elements?: {countdown?: {visible?: boolean}}} | undefined)?.elements?.countdown?.visible === false) {
    return false
  }
  return video.scenes.every((scene) =>
    (!video.config.strokeAnimation || scene.strokes.every((stroke) => stroke.paths.length === 0))
    && scene.revealFrame > scene.countdownStartFrame,
  )
}

export function sceneFrameSegments(scene: Pick<Scene, 'durationFrames' | 'countdownStartFrame' | 'revealFrame'>, sceneIndex: number) {
  const prefixHold = Math.min(scene.revealFrame, scene.countdownStartFrame + 1)
  const countdownFrames: number[] = []
  for (let frame = prefixHold; frame < scene.revealFrame; frame++) countdownFrames.push(frame)
  const suffixHold = scene.durationFrames - scene.revealFrame
  return {
    sceneIndex,
    baseFile: `base_${sceneIndex}.jpg`,
    revealFile: `reveal_${sceneIndex}.jpg`,
    prefixHold,
    countdownFrames,
    suffixHold,
  }
}

export function buildFastConcatManifest(scenes: readonly Pick<Scene, 'durationFrames' | 'countdownStartFrame' | 'revealFrame'>[], fps: number) {
  const lines = ['ffconcat version 1.0']
  let lastFile = ''
  for (let i = 0; i < scenes.length; i++) {
    const seg = sceneFrameSegments(scenes[i], i)
    if (seg.prefixHold > 0) {
      lines.push(`file '${seg.baseFile}'`, `duration ${(seg.prefixHold / fps).toFixed(9)}`)
      lastFile = seg.baseFile
    }
    for (const frame of seg.countdownFrames) {
      const name = `cd_${i}_${frame}.jpg`
      lines.push(`file '${name}'`, `duration ${(1 / fps).toFixed(9)}`)
      lastFile = name
    }
    if (seg.suffixHold > 0) {
      lines.push(`file '${seg.revealFile}'`, `duration ${(seg.suffixHold / fps).toFixed(9)}`)
      lastFile = seg.revealFile
    }
  }
  if (lastFile) lines.push(`file '${lastFile}'`)
  return lines.join('\n') + '\n'
}

async function resolveLocalMediaAsset(assetUrl: string) {
  if (!assetUrl) return null
  const trimmed = assetUrl.startsWith(`${origin}/`) ? assetUrl.slice(origin.length) : assetUrl
  const asset = /^\/api\/assets\/([a-f0-9]{64}\.(?:png|jpg|jpeg|webp))$/i.exec(trimmed)
  if (!asset) return null
  return readFile(path.join(dataDirectory, 'assets', asset[1])).catch(() => null)
}

async function duplicateOutput(source: string, target: string) {
  try {
    await link(source, target)
  } catch (error) {
    if (!['EXDEV', 'ENOTSUP', 'EPERM', 'ENOSYS', 'EMLINK'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    await copyFile(source, target, constants.COPYFILE_EXCL)
  }
}

function isRectWithinBounds(rect: Record<string, unknown> | undefined, maxWidth: number, maxHeight: number) {
  return Boolean(
    rect
    && typeof rect.x === 'number' && Number.isFinite(rect.x) && rect.x >= -2
    && typeof rect.y === 'number' && Number.isFinite(rect.y) && rect.y >= -2
    && typeof rect.width === 'number' && Number.isFinite(rect.width) && rect.width > 0
    && typeof rect.height === 'number' && Number.isFinite(rect.height) && rect.height > 0
    && rect.x + rect.width <= maxWidth + 2
    && rect.y + rect.height <= maxHeight + 2,
  )
}

export function isValidLayout(value: unknown, maxWidth: number, maxHeight: number): value is CountdownLayout {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const box = record.box as Record<string, unknown> | undefined
  const bar = record.bar as Record<string, unknown> | null | undefined
  const ring = record.ring as Record<string, unknown> | undefined
  return Number.isInteger(record.sceneIndex)
    && isRectWithinBounds(box, maxWidth, maxHeight)
    && isRectWithinBounds(ring, maxWidth, maxHeight)
    && (bar === null || bar === undefined || isRectWithinBounds(bar, maxWidth, maxHeight))
}

const workerHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: "Kanji Studio Noto Sans JP"; src: url("/font.ttf") format("truetype"); font-weight: 100 900; }
</style></head><body></body></html>`

const workerScript = `
function hexRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function fillRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
function drawBackgroundPatch(ctx, W, H, theme, bgBitmap, bx, by, bw, bh) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(bx, by, bw, bh);
  ctx.clip();
  ctx.fillStyle = theme.backgroundColor;
  ctx.fillRect(bx, by, bw, bh);
  if (bgBitmap) {
    const scale = Math.max(W / bgBitmap.width, H / bgBitmap.height);
    const dw = bgBitmap.width * scale;
    const dh = bgBitmap.height * scale;
    ctx.globalAlpha = 0.3;
    ctx.drawImage(bgBitmap, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.globalAlpha = 1;
  }
  const grads = [
    { cx: 0.10 * W, cy: 0.15 * H, alpha: 0x1a / 255, stop: 0.46 },
    { cx: 0.98 * W, cy: 0.82 * H, alpha: 0x26 / 255, stop: 0.38 },
  ];
  for (const g of grads) {
    const dx = Math.max(g.cx, W - g.cx);
    const dy = Math.max(g.cy, H - g.cy);
    const rx = dx * Math.SQRT2;
    const ry = dy * Math.SQRT2;
    ctx.save();
    ctx.translate(g.cx, g.cy);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, hexRgba(theme.primaryColor, g.alpha));
    grad.addColorStop(g.stop, hexRgba(theme.primaryColor, 0));
    ctx.fillStyle = grad;
    ctx.fillRect((bx - g.cx) / rx, (by - g.cy) / ry, bw / rx, bh / ry);
    ctx.restore();
  }
  ctx.restore();
}
function computeLogoRect(W, H, theme, bmp) {
  if (!bmp || !bmp.width || !bmp.height) return null;
  const padX = W * 0.035;
  const padY = H * 0.035;
  const safeW = W - padX * 2;
  const safeH = H - padY * 2;
  const boxW = safeW * (theme.logoSize / 100);
  const maxH = safeH * (Math.min(45, theme.logoSize * 1.5) / 100);
  const boxH = Math.min(boxW * (bmp.height / bmp.width), maxH);
  const left = padX + (safeW - boxW) * (theme.logoX / 100);
  const top = padY + (safeH - boxH) * (theme.logoY / 100);
  const scale = Math.min(boxW / bmp.width, boxH / bmp.height);
  const drawW = bmp.width * scale;
  const drawH = bmp.height * scale;
  return {
    x: left + (boxW - drawW) / 2,
    y: top + (boxH - drawH) / 2,
    w: drawW,
    h: drawH,
  };
}
self.onmessage = async ({ data }) => {
  const { width, height, fps, theme, fontUrl, bgUrl, logoUrl, tasks, port } = data;
  const font = new FontFace('Kanji Studio Noto Sans JP', 'url(' + fontUrl + ')', { weight: '100 900' });
  await font.load();
  self.fonts.add(font);
  let bgBitmap = null;
  if (bgUrl) {
    const bgRes = await fetch(bgUrl);
    bgBitmap = await createImageBitmap(await bgRes.blob());
  }
  let logoBitmap = null;
  if (logoUrl) {
    const logoRes = await fetch(logoUrl);
    logoBitmap = await createImageBitmap(await logoRes.blob());
  }
  const logoDraw = computeLogoRect(width, height, theme, logoBitmap);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  const bitmaps = new Map();
  const bgPatches = new Map();
  const uploads = new Set();
  let uploadError = null;
  async function enqueueUpload(name, blobPromise) {
    if (uploadError) throw uploadError;
    const blob = await blobPromise;
    const body = await blob.arrayBuffer();
    while (uploads.size >= 4) {
      await Promise.race(uploads);
      if (uploadError) throw uploadError;
    }
    let job;
    job = fetch('http://127.0.0.1:' + port + '/frame/' + name, { method: 'POST', body })
      .then((res) => {
        if (!res.ok) throw new Error('Frame upload HTTP ' + res.status);
      })
      .catch((err) => {
        uploadError ??= err;
      })
      .finally(() => uploads.delete(job));
    uploads.add(job);
  }
  for (const task of tasks) {
    if (task.kind === 'cache-bitmap') {
      const bmp = await createImageBitmap(new Blob([task.png], { type: 'image/png' }));
      bitmaps.set(task.cacheKey, bmp);
    } else if (task.kind === 'keyframe') {
      const bmp = await createImageBitmap(new Blob([task.png], { type: 'image/png' }));
      if (task.cacheKey) bitmaps.set(task.cacheKey, bmp);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bmp, 0, 0);
      if (!task.cacheKey) bmp.close();
      await enqueueUpload(task.name, canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
    } else {
      const baseBmp = bitmaps.get('base_' + task.sceneIndex);
      const { layout, countdownStartFrame, revealFrame } = task;
      const countdownFrames = Math.max(0, revealFrame - countdownStartFrame);
      const bx = Math.max(0, Math.floor(layout.box.x) - 1);
      const by = Math.max(0, Math.floor(layout.box.y) - 1);
      const bw = Math.min(width - bx, Math.ceil(layout.box.width) + 2);
      const bh = Math.min(height - by, Math.ceil(layout.box.height) + 2);
      const patchKey = bx + ',' + by + ',' + bw + ',' + bh;
      let bgPatch = bgPatches.get(patchKey);
      if (!bgPatch) {
        bgPatch = new OffscreenCanvas(bw, bh);
        const pctx = bgPatch.getContext('2d');
        pctx.translate(-bx, -by);
        drawBackgroundPatch(pctx, width, height, theme, bgBitmap, bx, by, bw, bh);
        bgPatches.set(patchKey, bgPatch);
      }
      const logoHitsPatch = Boolean(
        logoDraw && logoBitmap
        && !(logoDraw.x + logoDraw.w < bx || logoDraw.x > bx + bw || logoDraw.y + logoDraw.h < by || logoDraw.y > by + bh)
      );
      const bar = layout.bar;
      const ring = layout.ring;
      const rcx = ring.x + ring.width / 2;
      const rcy = ring.y + ring.height / 2;
      const scale = ring.width / 100;
      const radius = 43 * scale;
      const lineW = 6 * scale;
      const fontFamily = theme.fontFamily === 'Noto Sans JP' ? '"Kanji Studio Noto Sans JP"' : theme.fontFamily;
      const cdAccent = (theme.elements && theme.elements.countdown && theme.elements.countdown.color) || theme.primaryColor;
      const textFont = layout.fontWeight + ' ' + layout.fontSize + 'px ' + fontFamily + ', "Kanji Studio Noto Sans JP", "Noto Sans JP", sans-serif';

      for (const frame of task.frames) {
        const remaining = Math.min(countdownFrames, Math.max(0, revealFrame - frame));
        const progress = countdownFrames ? remaining / countdownFrames : 0;
        const seconds = Math.ceil(remaining / fps);
        ctx.drawImage(baseBmp, 0, 0);
        ctx.drawImage(bgPatch, bx, by);

        if (theme.countdownStyle !== 'ring' && bar) {
          fillRoundedRect(ctx, bar.x, bar.y, bar.width, bar.height, bar.radius);
          ctx.fillStyle = hexRgba(cdAccent, 0x22 / 255);
          ctx.fill();
          if (progress > 0) {
            ctx.save();
            fillRoundedRect(ctx, bar.x, bar.y, bar.width, bar.height, bar.radius);
            ctx.clip();
            ctx.fillStyle = cdAccent;
            ctx.fillRect(bar.x, bar.y, bar.width * progress, bar.height);
            ctx.restore();
          }
        }
        if (theme.countdownStyle !== 'bar') {
          ctx.lineWidth = lineW;
          ctx.lineCap = 'butt';
          ctx.strokeStyle = hexRgba(cdAccent, 0.16);
          ctx.beginPath();
          ctx.arc(rcx, rcy, radius, 0, Math.PI * 2);
          ctx.stroke();
          if (progress > 0) {
            ctx.lineCap = 'round';
            ctx.strokeStyle = cdAccent;
            ctx.beginPath();
            ctx.arc(rcx, rcy, radius, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.fillStyle = cdAccent;
        ctx.font = textFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(seconds), rcx, rcy + layout.fontSize * 0.04);

        if (logoHitsPatch) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(bx, by, bw, bh);
          ctx.clip();
          ctx.globalAlpha = theme.logoOpacity;
          ctx.drawImage(logoBitmap, logoDraw.x, logoDraw.y, logoDraw.w, logoDraw.h);
          ctx.restore();
        }

        await enqueueUpload('cd_' + task.sceneIndex + '_' + frame + '.jpg', canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
      }
    }
  }
  while (uploads.size > 0) await Promise.all([...uploads]);
  if (uploadError) throw uploadError;
  for (const bmp of bitmaps.values()) bmp.close();
  if (bgBitmap) bgBitmap.close();
  if (logoBitmap) logoBitmap.close();
  self.postMessage({ finished: true });
};
`

export async function renderFastVideo({
  composition, serveUrl, browser, inputProps, signal, onProgress, outputLocation, temporaryDirectory,
}: FastRenderOptions): Promise<boolean> {
  signal.throwIfAborted()
  const existing = await lstat(outputLocation).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  })
  if (existing) throw new Error('Tệp xuất đã tồn tại.')

  const scenes = inputProps.scenes
  const sceneStarts: number[] = []
  let totalFrames = 0
  for (const scene of scenes) {
    sceneStarts.push(totalFrames)
    totalFrames += scene.durationFrames
  }
  if (!totalFrames || totalFrames !== composition.durationInFrames) {
    throw new Error('Số khung hình trong timeline không khớp video.')
  }

  const keyFrames: number[] = []
  for (let i = 0; i < scenes.length; i++) {
    keyFrames.push(sceneStarts[i], sceneStarts[i] + scenes[i].revealFrame)
  }

  const keyBuffers = new Map<number, Buffer>()
  const layouts = new Map<number, CountdownLayout>()
  const concurrency = Math.min(keyFrames.length, Math.max(2, availableParallelism()))
  const {cancel, cancelSignal} = makeCancelSignal()
  const onAbort = () => cancel()
  signal.addEventListener('abort', onAbort, {once: true})

  try {
    await renderFrames({
      composition, inputProps: {...inputProps}, serveUrl, puppeteerInstance: browser,
      outputDir: null, frames: keyFrames, muted: true, imageFormat: 'png', concurrency, cancelSignal,
      onStart: () => onProgress(0),
      onFrameUpdate: count => onProgress(0.15 * count / keyFrames.length),
      onFrameBuffer: (buffer, frame) => { keyBuffers.set(frame, buffer) },
      onBrowserLog: (log) => {
        const marker = '__KANJI_CD_RECT__:'
        if (!log.text.startsWith(marker)) return
        try {
          const parsed = JSON.parse(log.text.slice(marker.length)) as unknown
          if (isValidLayout(parsed, composition.width, composition.height)) layouts.set(parsed.sceneIndex, parsed)
        } catch {
          // Ignore malformed log entries.
        }
      },
      logLevel: 'warn',
    })
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
  signal.throwIfAborted()

  if (keyBuffers.size !== keyFrames.length || layouts.size !== scenes.length) {
    return false
  }

  const outputDir = await mkdtemp(path.join(temporaryDirectory, 'fast-'))
  const [fontBytes, bgBytes, logoBytes] = await Promise.all([
    readFile(path.join(rootDirectory, 'public', 'fonts', 'NotoSansJP.ttf')),
    resolveLocalMediaAsset(inputProps.config.theme.backgroundImage),
    resolveLocalMediaAsset(inputProps.config.theme.logoImage),
  ])
  if (inputProps.config.theme.backgroundImage && !bgBytes) return false
  if (inputProps.config.theme.logoImage && !logoBytes) return false

  let doneUnits = 0
  let totalRenderUnits = 1
  const pendingWrites: Array<Promise<void>> = []
  const server = http.createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/worker.html') {
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(workerHtml)
      return
    }
    if (request.method === 'GET' && request.url === '/favicon.ico') {
      response.writeHead(204).end()
      return
    }
    if (request.method === 'GET' && request.url === '/font.ttf') {
      response.writeHead(200, {'Content-Type': 'font/ttf'}).end(fontBytes)
      return
    }
    if (request.method === 'GET' && request.url === '/bg-image' && bgBytes) {
      response.writeHead(200, {'Content-Type': 'application/octet-stream'}).end(bgBytes)
      return
    }
    if (request.method === 'GET' && request.url === '/logo-image' && logoBytes) {
      response.writeHead(200, {'Content-Type': 'application/octet-stream'}).end(logoBytes)
      return
    }
    if (request.method === 'POST' && request.url?.startsWith('/frame/')) {
      const filename = request.url.slice('/frame/'.length)
      if (!/^[a-z0-9_]+\.jpg$/.test(filename)) {
        response.writeHead(400).end()
        return
      }
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const write = writeFile(path.join(outputDir, filename), Buffer.concat(chunks)).then(() => {
          doneUnits++
          if (!signal.aborted) onProgress(0.15 + 0.67 * Math.min(1, doneUnits / totalRenderUnits))
        })
        pendingWrites.push(write)
        write.then(
          () => response.writeHead(200).end('ok'),
          () => response.writeHead(500).end('err'),
        )
      })
      return
    }
    response.writeHead(404).end()
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as {port: number}).port
  let page: Awaited<ReturnType<HeadlessBrowser['newPage']>> | undefined
  const abortWorkerPage = () => { void page?.close().catch(() => undefined) }
  signal.addEventListener('abort', abortWorkerPage, {once: true})

  try {
    const workerCount = Math.min(8, Math.max(2, availableParallelism()))
    const allCountdownItems: Array<{sceneIndex: number; frame: number}> = []
    const keyframeSpecs: Array<{kind: 'keyframe'; name: string; cacheKey?: string; pngBase64: string}> = []
    for (let i = 0; i < scenes.length; i++) {
      const seg = sceneFrameSegments(scenes[i], i)
      keyframeSpecs.push({
        kind: 'keyframe', name: seg.baseFile, cacheKey: `base_${i}`,
        pngBase64: keyBuffers.get(sceneStarts[i])!.toString('base64'),
      })
      keyframeSpecs.push({
        kind: 'keyframe', name: seg.revealFile,
        pngBase64: keyBuffers.get(sceneStarts[i] + scenes[i].revealFrame)!.toString('base64'),
      })
      for (const frame of seg.countdownFrames) {
        allCountdownItems.push({sceneIndex: i, frame})
      }
    }
    totalRenderUnits = Math.max(1, keyframeSpecs.length + allCountdownItems.length)

    page = await browser.newPage({
      context: () => null,
      logLevel: 'warn', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => undefined,
    })
    await page.setViewport({
      width: composition.width, height: composition.height, deviceScaleFactor: 1,
    })
    await page.goto({url: `http://127.0.0.1:${port}/worker.html`, timeout: 15_000})

    await page.evaluate(async (payload) => {
      const {width, height, fps, theme, port, workerCount, workerScript, keyframeSpecs, scenesMeta, layoutsList, countdownItems} = payload
      const workerUrl = URL.createObjectURL(new Blob([workerScript], {type: 'application/javascript'}))
      const decode = (b64: string) => {
        const raw = atob(b64)
        const arr = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
        return arr.buffer
      }
      const keyframeBytes = keyframeSpecs.map((item: {kind: 'keyframe'; name: string; cacheKey?: string; pngBase64: string}) => ({
        kind: item.kind, name: item.name, cacheKey: item.cacheKey, png: decode(item.pngBase64),
      }))
      const baseByScene = new Map<number, ArrayBuffer>()
      for (let i = 0; i < keyframeBytes.length; i++) {
        const entry = keyframeBytes[i]
        if (entry.cacheKey?.startsWith('base_')) baseByScene.set(Number(entry.cacheKey.slice(5)), entry.png)
      }
      const layoutByScene = new Map<number, unknown>(layoutsList.map((item: {sceneIndex: number}) => [item.sceneIndex, item]))
      const buckets: Array<Array<Record<string, unknown>>> = Array.from({length: workerCount}, () => [])

      for (let i = 0; i < keyframeBytes.length; i++) {
        const item = keyframeBytes[i]
        buckets[i % workerCount].push({kind: 'keyframe', name: item.name, cacheKey: item.cacheKey, writeOutput: true, png: item.png.slice(0)})
      }
      const perWorkerSceneFrames = Array.from({length: workerCount}, () => new Map<number, number[]>())
      for (let i = 0; i < countdownItems.length; i++) {
        const item = countdownItems[i]
        const wIdx = i % workerCount
        const list = perWorkerSceneFrames[wIdx].get(item.sceneIndex) ?? []
        list.push(item.frame)
        perWorkerSceneFrames[wIdx].set(item.sceneIndex, list)
      }
      for (let wIdx = 0; wIdx < workerCount; wIdx++) {
        for (const [sceneIndex, frames] of perWorkerSceneFrames[wIdx]) {
          if (!buckets[wIdx].some(t => t.cacheKey === 'base_' + sceneIndex)) {
            buckets[wIdx].unshift({
              kind: 'cache-bitmap', cacheKey: 'base_' + sceneIndex,
              png: baseByScene.get(sceneIndex)!.slice(0),
            })
          }
          const meta = scenesMeta[sceneIndex]
          buckets[wIdx].push({
            kind: 'countdown',
            sceneIndex,
            frames,
            layout: layoutByScene.get(sceneIndex),
            countdownStartFrame: meta.countdownStartFrame,
            revealFrame: meta.revealFrame,
          })
        }
      }

      const fontUrl = `http://127.0.0.1:${port}/font.ttf`
      const bgUrl = theme.backgroundImage ? `http://127.0.0.1:${port}/bg-image` : ''
      const logoUrl = theme.logoImage ? `http://127.0.0.1:${port}/logo-image` : ''
      await Promise.all(buckets.map(tasks => new Promise<void>((resolve, reject) => {
        if (!tasks.length) return resolve()
        const worker = new Worker(workerUrl)
        worker.onmessage = ({data}) => {
          if (data.finished) { worker.terminate(); resolve() }
        }
        worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || 'Worker error')) }
        const transfers = tasks.filter(t => t.png instanceof ArrayBuffer).map(t => t.png as ArrayBuffer)
        worker.postMessage({width, height, fps, theme, fontUrl, bgUrl, logoUrl, tasks, port}, transfers)
      })))
      URL.revokeObjectURL(workerUrl)
    }, {
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      theme: inputProps.config.theme,
      port,
      workerCount,
      workerScript,
      keyframeSpecs,
      scenesMeta: scenes.map(s => ({countdownStartFrame: s.countdownStartFrame, revealFrame: s.revealFrame})),
      layoutsList: [...layouts.values()],
      countdownItems: allCountdownItems,
    })
    signal.throwIfAborted()
    await Promise.all(pendingWrites)
    onProgress(0.82)

    const concatFile = path.join(outputDir, 'concat.txt')
    await writeFile(concatFile, buildFastConcatManifest(scenes, composition.fps))

    const stagingFile = path.join(outputDir, 'encoded.mp4')
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-n', '-f', 'concat', '-safe', '0', '-i', concatFile,
      '-fps_mode', 'cfr', '-r', String(composition.fps), '-frames:v', String(totalFrames),
      '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats', stagingFile,
    ], signal, line => {
      const frame = Number(/^frame=(\d+)$/.exec(line.trim())?.[1])
      if (Number.isFinite(frame)) onProgress(0.82 + 0.18 * Math.min(1, frame / totalFrames))
    })
    signal.throwIfAborted()
    await duplicateOutput(stagingFile, outputLocation)
    if (signal.aborted) {
      await rm(outputLocation, {force: true})
      signal.throwIfAborted()
    }
    onProgress(1)
    return true
  } finally {
    signal.removeEventListener('abort', abortWorkerPage)
    await page?.close().catch(() => undefined)
    server.close()
  }
}
