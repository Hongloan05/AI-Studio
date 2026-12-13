import { access, mkdtemp, rm, stat } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { getVideoMetadata, makeCancelSignal, openBrowser, renderMedia } from '@remotion/renderer'
import type { HeadlessBrowser } from '@remotion/renderer'
import type { VideoConfig } from 'remotion'
import type { VideoProps } from '../../shared/contracts.ts'
import { quizCompositionId, quizDimensions } from '../../shared/video-metadata.ts'
import { renderFastVideo, shouldRenderFastVideo } from './fast-video.ts'
import { canStoreFrameSequence, renderSparseVideo, shouldRenderSparseVideo } from './sparse-video.ts'
import { muxVideoAudio } from './render-audio.ts'
import { bundleQuiz, productionQuizBundle } from './quiz-bundle.ts'

export interface RenderedMedia {
  width: number
  height: number
  fps: number
  duration: number
  hasAudio: boolean
  size: number
}

async function findWindowsBrowser() {
  if (process.platform !== 'win32') return null
  const programDirectories = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
  const candidates = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
  for (const executable of candidates) {
    for (const directory of programDirectories) {
      if (!directory) continue
      const filename = path.join(directory, executable)
      try {
        await access(filename)
        return filename
      } catch {
        // Fall back to the next installed browser or Remotion's managed browser.
      }
    }
  }
  return null
}

export class VideoRenderer {
  private bundlePromise?: Promise<string>
  private browserPromise?: Promise<HeadlessBrowser>
  private browserUsers = 0
  private browserIdleTimer?: NodeJS.Timeout
  private chromeLock: Promise<void> = Promise.resolve()
  private readonly projectDirectory: string
  private readonly production: boolean

  constructor(projectDirectory: string, production = false) {
    this.projectDirectory = projectDirectory
    this.production = production
  }

  private withChromeTurn<T>(signal: AbortSignal, work: (browser: HeadlessBrowser) => Promise<T>): Promise<T> {
    const turn = this.chromeLock.catch(() => undefined).then(async () => {
      if (signal.aborted) return undefined as T
      const browser = await this.acquireBrowser()
      let broken = false
      try {
        return await work(browser)
      } catch (error) {
        broken = true
        throw error
      } finally {
        this.releaseBrowser(broken)
      }
    })
    this.chromeLock = turn.then(() => undefined, () => undefined)
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason)
        return
      }
      const onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      turn.then(
        (value) => {
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        },
        (error) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
  }

  private async acquireBrowser(): Promise<HeadlessBrowser> {
    if (this.browserIdleTimer) {
      clearTimeout(this.browserIdleTimer)
      this.browserIdleTimer = undefined
    }
    this.browserUsers++
    try {
      this.browserPromise ??= findWindowsBrowser().then((browserExecutable) => {
        const chromeMode = browserExecutable ? 'chrome-for-testing' : 'headless-shell'
        return openBrowser('chrome', { browserExecutable, chromeMode, logLevel: 'warn' })
      }).catch((error) => {
        this.browserPromise = undefined
        throw error
      })
      const browser = await this.browserPromise
      return browser
    } catch (error) {
      this.browserUsers--
      throw error
    }
  }

  private releaseBrowser(broken = false) {
    this.browserUsers = Math.max(0, this.browserUsers - 1)
    if (broken) {
      const closing = this.browserPromise
      this.browserPromise = undefined
      void closing?.then(browser => browser.close({ silent: true })).catch(() => undefined)
      return
    }
    if (this.browserUsers === 0) {
      this.browserIdleTimer = setTimeout(() => {
        if (this.browserUsers > 0) return
        const closing = this.browserPromise
        this.browserPromise = undefined
        void closing?.then(browser => browser.close({ silent: true })).catch(() => undefined)
      }, 30_000)
      this.browserIdleTimer.unref()
    }
  }

  async dispose() {
    if (this.browserIdleTimer) {
      clearTimeout(this.browserIdleTimer)
      this.browserIdleTimer = undefined
    }
    const closing = this.browserPromise
    this.browserPromise = undefined
    if (closing) await closing.then(browser => browser.close({ silent: true })).catch(() => undefined)
  }

  private getBundle() {
    this.bundlePromise ??= this.resolveBundle().catch(error => {
      this.bundlePromise = undefined
      throw error
    })
    return this.bundlePromise
  }

  private async resolveBundle() {
    if (this.production) {
      const directory = productionQuizBundle(this.projectDirectory)
      try {
        await access(path.join(directory, 'index.html'))
        return directory
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return bundleQuiz(this.projectDirectory)
  }

  async render(video: VideoProps, outputLocation: string, signal: AbortSignal, onProgress: (progress: number) => void): Promise<RenderedMedia> {
    signal.throwIfAborted()
    const inputProps = { ...video }
    // All metadata is deterministic and shared with the Player and composition.
    // Resolving it here saves a second browser page and local server per export.
    const composition: VideoConfig = {
      ...quizDimensions(video), id: quizCompositionId, props: inputProps, defaultProps: {},
      defaultCodec: null, defaultOutName: null, defaultVideoImageFormat: null,
      defaultPixelFormat: null, defaultProResProfile: null, defaultSampleRate: null,
    }
    const expectsAudio = video.scenes.some(scene => scene.questionAudio || scene.answerAudio)
      || Boolean(video.config.theme.backgroundMusic || video.config.theme.countdownSound || video.config.theme.correctSound)
    const { cancel, cancelSignal } = makeCancelSignal()

    let scratch: string | undefined
    try {
      if (shouldRenderSparseVideo(video) && await canStoreFrameSequence(tmpdir(), composition)) {
        scratch = await mkdtemp(path.join(tmpdir(), 'kanji-quiz-'))
        const silentVideo = expectsAudio ? path.join(scratch, 'silent.mp4') : outputLocation
        const visualProps = expectsAudio ? {
          config: { ...video.config, theme: { ...video.config.theme, backgroundMusic: '', correctSound: '', countdownSound: '' } },
          scenes: video.scenes.map(scene => ({ ...scene, questionAudio: undefined, answerAudio: undefined })),
        } : inputProps
        const renderProgress = (progress: number) => onProgress(progress * (expectsAudio ? 0.95 : 1))
        await this.withChromeTurn(signal, async (browser) => {
          const serveUrl = await this.getBundle()
          signal.throwIfAborted()
          const usedFast = shouldRenderFastVideo(video) && await renderFastVideo({
            serveUrl, inputProps: visualProps, composition: { ...composition, props: visualProps },
            browser, signal, outputLocation: silentVideo, temporaryDirectory: scratch!, onProgress: renderProgress,
          })
          if (!usedFast) {
            await renderSparseVideo({
              serveUrl, inputProps: visualProps, composition: { ...composition, props: visualProps },
              browser, signal, outputLocation: silentVideo, temporaryDirectory: scratch!, onProgress: renderProgress,
            })
          }
        })
        if (expectsAudio) {
          await muxVideoAudio(silentVideo, video, outputLocation, signal, progress => onProgress(0.95 + 0.05 * progress))
        }
      } else {
        await this.withChromeTurn(signal, async (browser) => {
          const serveUrl = await this.getBundle()
          signal.throwIfAborted()
          signal.addEventListener('abort', cancel, { once: true })
          try {
            await renderMedia({ serveUrl, inputProps, composition, puppeteerInstance: browser, outputLocation,
              codec: 'h264', audioCodec: 'aac', pixelFormat: 'yuv420p', x264Preset: 'superfast',
              concurrency: Math.min(4, Math.max(2, availableParallelism())),
              cancelSignal, onProgress: ({ progress }) => onProgress(progress), logLevel: 'warn', overwrite: false })
          } finally {
            signal.removeEventListener('abort', cancel)
          }
        })
      }
      signal.throwIfAborted()
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
    }

    const [info, file] = await Promise.all([getVideoMetadata(outputLocation, { logLevel: 'warn' }), stat(outputLocation)])
    const expectedDuration = composition.durationInFrames / composition.fps

    if (file.size === 0 || info.codec !== 'h264' || info.width !== video.config.resolution.width
      || info.height !== video.config.resolution.height || Math.abs(info.fps - video.config.fps) > 0.01
      || info.durationInSeconds === null || Math.abs(info.durationInSeconds - expectedDuration) > Math.max(0.05, 2 / video.config.fps)
      || (expectsAudio && info.audioCodec !== 'aac')) {
      throw new Error('Kiểm tra MP4 thất bại: kích thước, FPS, codec, audio hoặc thời lượng không khớp timeline.')
    }

    return { width: info.width, height: info.height, fps: info.fps, duration: info.durationInSeconds,
      hasAudio: info.audioCodec !== null, size: file.size }
  }
}
