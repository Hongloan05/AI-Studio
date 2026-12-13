import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { analysisSchema, defaultTheme } from '../shared/contracts.ts'
import type { VideoProps } from '../shared/contracts.ts'
import { RenderQueue } from '../server/render/render-queue.ts'
import { createZipArchive } from '../server/render/zip.ts'
import { groupQueueItems, paginateItems, partitionQueueGroups } from '../src/services/jobs.ts'
import type { RenderJob } from '../src/services/jobs.ts'

test('createZipArchive creates a valid Windows-extractable ZIP preserving exact bytes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kanji-zip-test-'))
  try {
    const first = path.join(dir, 'video_001.mp4')
    const second = path.join(dir, 'video_002.mp4')
    const payload1 = Buffer.from('MP4-FIRST-VIDEO-BYTES-' + 'A'.repeat(2048))
    const payload2 = Buffer.from('MP4-SECOND-VIDEO-BYTES-' + 'B'.repeat(4096))
    await writeFile(first, payload1)
    await writeFile(second, payload2)

    const archive = path.join(dir, 'bundle.zip')
    await createZipArchive([
      { name: 'video_001.mp4', path: first },
      { name: 'video_002.mp4', path: second },
    ], archive)

    if (process.platform === 'win32') {
      const unpacked = path.join(dir, 'unpacked')
      execFileSync('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${unpacked}' -Force`,
      ])
      assert.deepEqual(await readFile(path.join(unpacked, 'video_001.mp4')), payload1)
      assert.deepEqual(await readFile(path.join(unpacked, 'video_002.mp4')), payload2)
    } else {
      const archiveBytes = await readFile(archive)
      assert.equal(archiveBytes.readUInt32LE(0), 0x04034b50)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('RenderQueue bundles completed N-video batch into one combined ZIP archive', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'kanji-batch-queue-'))
  try {
    await mkdir(path.join(root, 'output'), { recursive: true })
    const queue = new RenderQueue({
      rootDirectory: root,
      settings: async () => ({ outputDirectory: 'output', renderConcurrency: 2 }),
      prepare: async (analysis, index) => ({
        config: analysis.config,
        scenes: [{
          question: analysis.questions[index] ?? analysis.questions[0],
          strokes: [],
          durationFrames: 300,
          countdownStartFrame: 0,
          revealFrame: 150,
        }],
      }) as VideoProps,
      renderer: {
        render: async (video, outputLocation) => {
          const tag = video.scenes[0].question.word.kanji
          await writeFile(outputLocation, Buffer.from(`MOCK-MP4-${tag}`))
          return { width: 1080, height: 1920, fps: 30, duration: 10, hasAudio: false, size: 16 }
        },
      },
    })
    await queue.init()

    const analysis = analysisSchema.parse({
      config: {
        videoCount: 2,
        words: ['肉', '魚'],
        videoQuestionCounts: [1, 1],
        secondsPerQuestion: 10,
        countdownSeconds: 5,
        optionsCount: 2,
        questionText: 'これはなんですか？',
        strokeAnimation: false,
        answerVoice: false,
        voiceEnabled: false,
        theme: defaultTheme,
        resolution: { width: 1080, height: 1920 },
        fps: 30,
        removeDuplicates: false,
        outputFileName: 'Multi_Test',
      },
      questions: [
        { id: 'q1', word: { id: 'w1', kanji: '肉', reading: 'にく', meaning: 'Thịt', characters: ['肉'] }, options: ['にく', 'さかな'], correctIndex: 0, needsReview: false },
        { id: 'q2', word: { id: 'w2', kanji: '魚', reading: 'さかな', meaning: 'Cá', characters: ['魚'] }, options: ['にく', 'さかな'], correctIndex: 1, needsReview: false },
      ],
      warnings: [],
    })

    const jobs = await queue.enqueue(analysis)
    assert.equal(jobs.length, 2)
    assert.ok(jobs[0].batchId)
    assert.equal(jobs[0].batchId, jobs[1].batchId)

    let settled = queue.list()
    for (let attempt = 0; attempt < 100; attempt++) {
      settled = queue.list()
      if (settled.every(job => job.status === 'completed')) break
      await new Promise(resolve => setTimeout(resolve, 25))
    }

    assert.ok(settled.every(job => job.status === 'completed'))
    const batchJobs = queue.batch(jobs[0].batchId!)
    assert.equal(batchJobs.length, 2)
    assert.ok(batchJobs[0].archivePath && batchJobs[0].archivePath.endsWith('.zip'))
    assert.equal(batchJobs[0].archivePath, batchJobs[1].archivePath)
    assert.equal(batchJobs[0].archiveFileName, 'Multi_Test_001.zip')

    if (process.platform === 'win32') {
      const extracted = path.join(root, 'extracted')
      execFileSync('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        `Expand-Archive -LiteralPath '${batchJobs[0].archivePath}' -DestinationPath '${extracted}' -Force`,
      ])
      assert.equal(await readFile(path.join(extracted, batchJobs[0].fileName!), 'utf8'), 'MOCK-MP4-肉')
      assert.equal(await readFile(path.join(extracted, batchJobs[1].fileName!), 'utf8'), 'MOCK-MP4-魚')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('groupQueueItems groups multi-video batches into one package card in videoIndex order', () => {
  const mkJob = (overrides: Partial<RenderJob>): RenderJob => ({
    id: 'j1',
    videoIndex: 0,
    status: 'pending',
    progress: 0,
    message: 'Đang chờ',
    createdAt: '2026-12-11T16:42:54.000Z',
    updatedAt: '2026-12-11T16:42:54.000Z',
    ...overrides,
  })

  const activeGroups = groupQueueItems([
    mkJob({ id: 'b2', batchId: 'batch-a', batchTotal: 3, videoIndex: 1, status: 'rendering', progress: 40, message: 'Đang xuất MP4' }),
    mkJob({ id: 'b1', batchId: 'batch-a', batchTotal: 3, videoIndex: 0, status: 'completed', progress: 100, fileName: 'Kanji_001.mp4', outputPath: 'output/Kanji_001.mp4' }),
    mkJob({ id: 'b3', batchId: 'batch-a', batchTotal: 3, videoIndex: 2, status: 'pending', progress: 0 }),
    mkJob({ id: 's1', videoIndex: 0, status: 'completed', progress: 100, fileName: 'Single.mp4' }),
  ])

  assert.equal(activeGroups.length, 2)
  assert.equal(activeGroups[0].kind, 'batch')
  if (activeGroups[0].kind === 'batch') {
    assert.deepEqual(activeGroups[0].items.map(item => item.videoIndex), [0, 1, 2])
    assert.equal(activeGroups[0].completedCount, 1)
    assert.equal(activeGroups[0].activeCount, 2)
    assert.equal(activeGroups[0].status, 'active')
    assert.equal(activeGroups[0].progress, 47)
    assert.equal(activeGroups[0].archiveFileName, undefined)
  }
  assert.equal(activeGroups[1].kind, 'single')

  const doneGroups = groupQueueItems([
    mkJob({ id: 'b2', batchId: 'batch-a', batchTotal: 2, videoIndex: 1, status: 'completed', progress: 100, archiveFileName: 'Kanji_001.zip', archivePath: 'output/Kanji_001.zip' }),
    mkJob({ id: 'b1', batchId: 'batch-a', batchTotal: 2, videoIndex: 0, status: 'completed', progress: 100, archiveFileName: 'Kanji_001.zip', archivePath: 'output/Kanji_001.zip' }),
  ])
  assert.equal(doneGroups.length, 1)
  if (doneGroups[0].kind === 'batch') {
    assert.equal(doneGroups[0].status, 'completed')
    assert.equal(doneGroups[0].progress, 100)
    assert.equal(doneGroups[0].archiveFileName, 'Kanji_001.zip')
  }

  const buckets = partitionQueueGroups([
    ...activeGroups,
    ...doneGroups,
    mkJob({ id: 'p1', status: 'failed', progress: 0 }),
  ].map(entry => ('kind' in entry ? entry : { kind: 'single' as const, job: entry })))
  assert.equal(buckets.running.length, 1)
  assert.equal(buckets.completed.length, 2)
  assert.equal(buckets.paused.length, 1)

  const page2 = paginateItems([1, 2, 3, 4, 5, 6, 7], 2, 5)
  assert.deepEqual(page2.items, [6, 7])
  assert.equal(page2.currentPage, 2)
  assert.equal(page2.totalPages, 2)
  assert.equal(page2.startIndex, 6)
  assert.equal(page2.endIndex, 7)

  const clamped = paginateItems([1, 2], 5, 5)
  assert.equal(clamped.currentPage, 1)
  assert.deepEqual(clamped.items, [1, 2])
})
