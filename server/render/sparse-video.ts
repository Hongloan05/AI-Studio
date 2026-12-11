import {constants} from 'node:fs'
import {copyFile, link, lstat, mkdtemp, readdir, rename, rm, statfs, writeFile} from 'node:fs/promises'
import {availableParallelism} from 'node:os'
import path from 'node:path'
import {makeCancelSignal, renderFrames} from '@remotion/renderer'
import type {HeadlessBrowser} from '@remotion/renderer'
import type {VideoConfig} from 'remotion/no-react'
import type {Scene, VideoProps} from '../../shared/contracts.ts'
import {runFfmpeg} from './ffmpeg.ts'

type SceneTiming = Pick<Scene, 'durationFrames' | 'revealFrame'> & Partial<Pick<Scene, 'countdownStartFrame' | 'strokes'>>
const maxSparseOutputFrames = 18_000

interface HoldRange {
  sourceFrame: number
  firstFrame: number
  endFrame: number
}

function staticPrefixEnd(scene: SceneTiming, strokeAnimation: boolean) {
  const animated = strokeAnimation && (scene.strokes === undefined || scene.strokes.some(({paths}) => paths.length > 0))
  return animated ? 0 : Math.max(0, Math.min(scene.revealFrame - 1, scene.countdownStartFrame ?? 0))
}

export function planSparseFrames(scenes: readonly SceneTiming[], strokeAnimation = true) {
  const frames: number[] = []
  const holds: HoldRange[] = []
  let totalFrames = 0

  for (const scene of scenes) {
    const {durationFrames, revealFrame} = scene
    if (!Number.isSafeInteger(durationFrames) || !Number.isSafeInteger(revealFrame) || revealFrame < 0 || revealFrame >= durationFrames) {
      throw new Error('Timeline không hợp lệ để tối ưu khung hình.')
    }
    const firstSceneFrame = totalFrames
    const sourceFrame = firstSceneFrame + revealFrame
    totalFrames += durationFrames
    const prefixEnd = firstSceneFrame + staticPrefixEnd(scene, strokeAnimation)
    frames.push(firstSceneFrame)
    if (prefixEnd > firstSceneFrame) holds.push({sourceFrame: firstSceneFrame, firstFrame: firstSceneFrame + 1, endFrame: prefixEnd + 1})
    for (let frame = prefixEnd + 1; frame <= sourceFrame; frame++) frames.push(frame)
    // The revealed visuals are constant until the next question starts.
    if (sourceFrame + 1 < totalFrames) holds.push({sourceFrame, firstFrame: sourceFrame + 1, endFrame: totalFrames})
  }

  return {frames, holds, totalFrames}
}

export function buildConcatManifest(
  frameFilename: (frame: number) => string,
  frames: readonly number[],
  holds: readonly HoldRange[],
  fps: number,
) {
  const holdBySource = new Map(holds.map(hold => [hold.sourceFrame, hold.endFrame - hold.firstFrame + 1]))
  const lines = ['ffconcat version 1.0']
  for (const frame of frames) {
    const count = holdBySource.get(frame) ?? 1
    lines.push(`file '${frameFilename(frame).replace(/'/g, "'\\''")}'`, `duration ${(count / fps).toFixed(9)}`)
  }
  if (frames.length) {
    lines.push(`file '${frameFilename(frames[frames.length - 1]).replace(/'/g, "'\\''")}'`)
  }
  return lines.join('\n') + '\n'
}

export function shouldRenderSparseVideo(video: {
  config: {fps: number; strokeAnimation?: boolean; theme: {backgroundImage: string}}
  scenes: readonly SceneTiming[]
}) {
  // Uploaded PNG and WebP content may be animated, so preserve full rendering for these templates.
  const {backgroundImage} = video.config.theme
  if (backgroundImage && !/\.jpe?g(?:[?#]|$)/i.test(backgroundImage)) return false
  let total = 0
  let held = 0
  for (const scene of video.scenes) {
    total += scene.durationFrames
    held += scene.durationFrames - scene.revealFrame - 1 + staticPrefixEnd(scene, video.config.strokeAnimation ?? true)
  }
  // A short hold rarely saves enough to justify separate capture and encoding passes.
  return total <= maxSparseOutputFrames && held >= Math.max(video.config.fps, Math.ceil(total * 0.15))
}

export async function canStoreFrameSequence(directory: string, composition: Pick<VideoConfig, 'width' | 'height' | 'durationInFrames'>) {
  const estimatedBytes = Math.ceil(composition.width * composition.height / 8 + 32_768) * composition.durationInFrames
  try {
    const scratch = await statfs(directory)
    return scratch.bavail * scratch.bsize >= estimatedBytes
  } catch {
    return false
  }
}

interface SparseRenderOptions {
  composition: VideoConfig
  serveUrl: string
  browser: HeadlessBrowser
  inputProps: VideoProps
  signal: AbortSignal
  onProgress: (progress: number) => void
  outputLocation: string
  temporaryDirectory: string
}

async function duplicateFrame(source: string, target: string) {
  try {
    await link(source, target)
  } catch (error) {
    if (!['EXDEV', 'ENOTSUP', 'EPERM', 'ENOSYS', 'EMLINK'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    await copyFile(source, target, constants.COPYFILE_EXCL)
  }
}

export async function renderSparseVideo({composition, serveUrl, browser, inputProps, signal, onProgress,
  outputLocation, temporaryDirectory}: SparseRenderOptions): Promise<void> {
  signal.throwIfAborted()
  const existing = await lstat(outputLocation).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  })
  if (existing) throw new Error('Tệp xuất đã tồn tại.')
  const {frames, holds, totalFrames} = planSparseFrames(inputProps.scenes, inputProps.config.strokeAnimation)
  if (!frames.length || totalFrames !== composition.durationInFrames || totalFrames > maxSparseOutputFrames) {
    throw new Error('Số khung hình trong timeline không phù hợp với chế độ xuất tối ưu.')
  }
  const outputDir = await mkdtemp(path.join(temporaryDirectory, 'frames-'))
  const {cancelSignal, cancel} = makeCancelSignal()
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, {once: true})
  try {
    const concurrency = Math.min(4, Math.max(2, availableParallelism()))
    const capture = await renderFrames({
      composition, inputProps: {...inputProps}, serveUrl, puppeteerInstance: browser, outputDir,
      frames, muted: true, imageFormat: 'jpeg', jpegQuality: 84, imageSequencePattern: 'capture-[frame].[ext]', concurrency,
      onStart: () => onProgress(0), onFrameUpdate: count => onProgress(0.8 * count / frames.length),
      cancelSignal, logLevel: 'warn',
    })
    signal.throwIfAborted()
    const filenames = new Set(await readdir(outputDir))
    const zeroFilename = [...filenames].find(name => /^capture-0+\.jpeg$/.test(name))
    if (!zeroFilename || capture.frameCount !== frames.length) throw new Error('Remotion chưa tạo đủ khung hình để mã hóa video.')
    const capturedPadding = zeroFilename.length - 'capture-.jpeg'.length
    const padding = String(totalFrames - 1).length
    const frameFilename = (frame: number, digits = padding) => `capture-${String(frame).padStart(digits, '0')}.jpeg`
    for (const frame of frames) {
      signal.throwIfAborted()
      const captured = frameFilename(frame, capturedPadding)
      if (!filenames.has(captured)) throw new Error('Không tìm thấy khung hình Remotion theo chỉ số timeline.')
      if (capturedPadding !== padding) {
        await rename(path.join(outputDir, captured), path.join(outputDir, frameFilename(frame)))
      }
    }

    const concatFile = path.join(outputDir, 'concat.txt')
    await writeFile(concatFile, buildConcatManifest(frame => frameFilename(frame), frames, holds, composition.fps))

    const stagingFile = path.join(outputDir, 'encoded.mp4')
    onProgress(0.82)
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-n', '-f', 'concat', '-safe', '0', '-i', concatFile,
      '-fps_mode', 'cfr', '-r', String(composition.fps), '-frames:v', String(totalFrames),
      '-an', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats', stagingFile,
    ], signal, line => {
      const frame = Number(/^frame=(\d+)$/.exec(line.trim())?.[1])
      if (Number.isFinite(frame)) onProgress(0.82 + 0.18 * Math.min(1, frame / totalFrames))
    })
    signal.throwIfAborted()
    await duplicateFrame(stagingFile, outputLocation)
    if (signal.aborted) {
      await rm(outputLocation, {force: true})
      signal.throwIfAborted()
    }
    onProgress(1)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
