import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { analysisSchema } from '../../shared/contracts.ts'
import type { Analysis, VideoProps } from '../../shared/contracts.ts'
import { VideoRenderer } from './render-video.ts'
import type { RenderedMedia } from './render-video.ts'
import { createZipArchive } from './zip.ts'

type PreparationPhase = 'preparing' | 'generating-audio'
export type RenderStatus = 'pending' | PreparationPhase | 'rendering' | 'completed' | 'failed' | 'cancelled'

export interface RenderJob {
  id: string
  videoIndex: number
  batchId?: string
  batchTotal?: number
  status: RenderStatus
  progress: number
  message: string
  outputPath?: string
  fileName?: string
  archivePath?: string
  archiveFileName?: string
  createdAt: string
  updatedAt: string
  error?: string
  media?: RenderedMedia
}

interface QueueEntry { job: RenderJob; analysis: Analysis }

interface QueueOptions {
  rootDirectory: string
  production?: boolean
  renderer?: Pick<VideoRenderer, 'render'>
  settings: () => Promise<{ outputDirectory: string; renderConcurrency: number }>
  prepare: (analysis: Analysis, index: number, phase: (phase: PreparationPhase) => void, signal: AbortSignal) => Promise<VideoProps>
}

const messages: Record<RenderStatus, string> = {
  pending: 'Đang chờ', preparing: 'Đang chuẩn bị timeline', 'generating-audio': 'Đang chuẩn bị audio',
  rendering: 'Đang xuất MP4', completed: 'Đã xuất MP4', failed: 'Xuất video thất bại', cancelled: 'Đã hủy',
}

function outputStem(value: string) {
  const clean = value.normalize('NFC').replace(/\.mp4$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 90)
  return !clean || /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i.test(clean) ? 'Kanji_Quiz' : clean
}

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException).code
}

async function secureOutputDirectory(root: string, requested: string) {
  const workspace = await realpath(root)
  const output = path.join(workspace, 'output')
  const relative = path.relative(path.resolve(root, 'output'), path.resolve(root, requested))
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Thư mục lưu video phải nằm trong output/.')
  }
  let current = workspace
  for (const segment of ['output', ...relative.split(path.sep).filter(Boolean)]) {
    current = path.join(current, segment)
    await mkdir(current).catch(error => {
      if (errorCode(error) !== 'EEXIST') throw error
    })
    const entry = await lstat(current)
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Thư mục xuất không hỗ trợ liên kết filesystem.')
  }
  return relative ? current : output
}

async function publishFile(stagingPath: string, outputDir: string, stem: string, firstNumber: number, extension: string, signal: AbortSignal) {
  for (let offset = 0; offset < 10_000; offset += 1) {
    const name = `${stem}_${String(firstNumber + offset).padStart(3, '0')}${extension}`
    const output = path.join(outputDir, name)
    signal.throwIfAborted()
    try {
      await link(stagingPath, output)
      if (signal.aborted) {
        await rm(output, { force: true })
        signal.throwIfAborted()
      }
      return { name, output }
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error
    }
  }
  throw new Error(`Không tìm được tên file ${extension} còn trống.`)
}

export class RenderQueue {
  private readonly entries = new Map<string, QueueEntry>()
  private readonly running = new Map<string, AbortController>()
  private readonly writes = new Map<string, Promise<void>>()
  private readonly batchLocks = new Map<string, Promise<void>>()
  private readonly jobDirectory: string
  private readonly renderer: Pick<VideoRenderer, 'render'>
  private readonly options: QueueOptions
  private pumping = false
  private pumpRequested = false

  constructor(options: QueueOptions) {
    this.options = options
    this.jobDirectory = path.join(options.rootDirectory, 'data', 'jobs')
    this.renderer = options.renderer ?? new VideoRenderer(options.rootDirectory, options.production)
  }

  async init() {
    await mkdir(this.jobDirectory, { recursive: true })
    const filenames = await readdir(this.jobDirectory)
    for (const filename of filenames) {
      if (!/^[a-f0-9-]{36}\.json$/.test(filename)) continue
      try {
        const entry = JSON.parse(await readFile(path.join(this.jobDirectory, filename), 'utf8')) as QueueEntry
        if (entry.job.id !== path.basename(filename, '.json') || !(entry.job.status in messages)) continue
        entry.analysis = analysisSchema.parse(entry.analysis)
        if (['preparing', 'generating-audio', 'rendering'].includes(entry.job.status)) {
          this.transition(entry.job, 'failed', { error: 'Ứng dụng đã dừng trong khi xuất video. Có thể thử lại.' })
          await this.persist(entry)
        }
        this.entries.set(entry.job.id, entry)
      } catch {
        console.warn(`Skipped unreadable local render job ${filename}`)
      }
    }
    this.schedule()
  }

  list() {
    return Array.from(this.entries.values(), ({ job }) => ({ ...job }))
      .sort((first, second) => second.createdAt.localeCompare(first.createdAt) || first.videoIndex - second.videoIndex)
  }

  get(id: string) {
    const job = this.entries.get(id)?.job
    return job && { ...job }
  }

  batch(batchId: string) {
    return Array.from(this.entries.values(), ({ job }) => ({ ...job }))
      .filter(job => job.batchId === batchId)
      .sort((first, second) => first.videoIndex - second.videoIndex)
  }

  async enqueue(analysis: Analysis) {
    const createdAt = new Date().toISOString()
    const batchTotal = analysis.config.videoCount
    const batchId = batchTotal > 1 ? randomUUID() : undefined
    const entries = Array.from({ length: batchTotal }, (_, videoIndex): QueueEntry => ({
      job: {
        id: randomUUID(), status: 'pending', progress: 0, createdAt, updatedAt: createdAt, videoIndex,
        ...(batchId ? { batchId, batchTotal } : {}),
        message: messages.pending,
      },
      analysis,
    }))
    try {
      await Promise.all(entries.map(entry => this.persist(entry)))
    } catch (error) {
      await Promise.allSettled(entries.map(async ({ job }) => {
        await this.writes.get(job.id)?.catch(() => undefined)
        await rm(path.join(this.jobDirectory, `${job.id}.json`), { force: true })
      }))
      throw error
    }
    for (const entry of entries) this.entries.set(entry.job.id, entry)
    this.schedule()
    return entries.map(({ job }) => ({ ...job }))
  }

  async cancel(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return undefined
    const { job } = entry
    if (['completed', 'failed', 'cancelled'].includes(job.status)) return { ...job }
    this.running.get(id)?.abort()
    this.transition(job, 'cancelled')
    await this.persist(entry)
    this.schedule()
    return { ...job }
  }

  async retry(id: string) {
    const entry = this.entries.get(id)
    if (!entry) return undefined
    const { job } = entry
    if (job.status !== 'failed' && job.status !== 'cancelled') return { ...job }
    this.transition(job, 'pending', { progress: 0, error: undefined })
    await this.persist(entry)
    this.schedule()
    return { ...job }
  }

  private transition(job: RenderJob, status: RenderStatus, changes: Partial<RenderJob> = {}) {
    Object.assign(job, { status, message: messages[status], updatedAt: new Date().toISOString(), ...changes })
  }

  private persist(entry: QueueEntry) {
    const { id } = entry.job
    const file = path.join(this.jobDirectory, `${id}.json`)
    const temporary = `${file}.${randomUUID()}.tmp`
    const snapshot = JSON.stringify(entry)
    const writing = (this.writes.get(id) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      try {
        await mkdir(this.jobDirectory, { recursive: true })
        await writeFile(temporary, snapshot, { flag: 'wx' })
        await rename(temporary, file)
      } finally {
        await rm(temporary, { force: true })
      }
    })
    this.writes.set(id, writing)
    const clean = () => { if (this.writes.get(id) === writing) this.writes.delete(id) }
    void writing.then(clean, clean)
    return writing
  }

  private schedule() {
    this.pumpRequested = true
    if (this.pumping) return
    void this.pump().catch(() => console.error('Could not read local render queue settings'))
  }

  private async pump() {
    this.pumping = true
    this.pumpRequested = false
    try {
      const settings = await this.options.settings()
      for (const entry of this.entries.values()) {
        if (this.running.size >= settings.renderConcurrency) break
        if (entry.job.status !== 'pending' || this.running.has(entry.job.id)) continue
        const controller = new AbortController()
        this.running.set(entry.job.id, controller)
        void this.process(entry, settings.outputDirectory, controller.signal)
          .catch(() => console.error(`Could not save local render job ${entry.job.id}`))
          .finally(() => {
            this.running.delete(entry.job.id)
            this.schedule()
          })
      }
    } finally {
      this.pumping = false
      if (this.pumpRequested) this.schedule()
    }
  }

  private async process(entry: QueueEntry, outputDirectory: string, signal: AbortSignal) {
    const { job, analysis } = entry
    let stagingPath: string | undefined
    try {
      this.transition(job, 'preparing')
      await this.persist(entry)
      signal.throwIfAborted()
      const video = await this.options.prepare(analysis, job.videoIndex, phase => {
        if (!signal.aborted) this.transition(job, phase)
      }, signal)
      signal.throwIfAborted()
      const outputDir = await secureOutputDirectory(this.options.rootDirectory, outputDirectory)
      stagingPath = path.join(outputDir, `.kanji-${job.id}-${randomUUID()}.partial.mp4`)
      signal.throwIfAborted()
      this.transition(job, 'rendering')
      await this.persist(entry)
      const media = await this.renderer.render(video, stagingPath, signal, progress => {
        if (!signal.aborted) job.progress = Math.max(job.progress, Math.min(99, Math.floor(progress * 100)))
      })
      const stem = outputStem(analysis.config.outputFileName)
      const { name, output } = await publishFile(stagingPath, outputDir, stem, job.videoIndex + 1, '.mp4', signal)
      if (job.batchId && (job.batchTotal ?? 0) > 1) {
        await this.completeBatchEntry(entry, { outputPath: output, fileName: name, media }, outputDir, stem, signal)
      } else {
        this.transition(job, 'completed', { progress: 100, outputPath: output, fileName: name, media })
      }
    } catch (error) {
      if (!signal.aborted) this.transition(job, 'failed', { error: error instanceof Error ? error.message : String(error) })
    } finally {
      if (stagingPath) await rm(stagingPath, { force: true }).catch(() => undefined)
      await this.persist(entry)
    }
  }

  private async completeBatchEntry(
    entry: QueueEntry,
    result: { outputPath: string; fileName: string; media: RenderedMedia },
    outputDir: string,
    stem: string,
    signal: AbortSignal,
  ) {
    const batchId = entry.job.batchId!
    const prior = (this.batchLocks.get(batchId) ?? Promise.resolve()).catch(() => undefined)
    const run = prior.then(async () => {
      const { job } = entry
      const batchEntries = Array.from(this.entries.values())
        .filter(item => item.job.batchId === batchId)
        .sort((first, second) => first.job.videoIndex - second.job.videoIndex)
      const total = job.batchTotal ?? batchEntries.length
      const othersDone = batchEntries.length === total && batchEntries.every(item =>
        item === entry || (item.job.status === 'completed' && Boolean(item.job.outputPath)),
      )
      if (!othersDone) {
        this.transition(job, 'completed', { progress: 100, ...result })
        return
      }

      job.message = 'Đang nén tệp ZIP tổng'
      let stagingZip: string | undefined
      try {
        const inputs = batchEntries.map(item => {
          const itemPath = item === entry ? result.outputPath : item.job.outputPath!
          const itemName = item === entry ? result.fileName : (item.job.fileName ?? path.basename(itemPath))
          return { name: itemName, path: itemPath }
        })
        stagingZip = path.join(outputDir, `.kanji-batch-${batchId}-${randomUUID()}.partial.zip`)
        await createZipArchive(inputs, stagingZip, signal)
        const { name: archiveFileName, output: archivePath } = await publishFile(stagingZip, outputDir, stem, 1, '.zip', signal)
        for (const item of batchEntries) {
          item.job.archivePath = archivePath
          item.job.archiveFileName = archiveFileName
        }
        this.transition(job, 'completed', { progress: 100, ...result, archivePath, archiveFileName })
        await Promise.all(batchEntries.filter(item => item !== entry).map(item => this.persist(item)))
      } finally {
        if (stagingZip) await rm(stagingZip, { force: true }).catch(() => undefined)
      }
    })
    this.batchLocks.set(batchId, run)
    const release = () => { if (this.batchLocks.get(batchId) === run) this.batchLocks.delete(batchId) }
    void run.then(release, release)
    return run
  }
}
