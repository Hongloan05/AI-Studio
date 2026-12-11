import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RenderInternals } from '@remotion/renderer'
import { extractStrokePaths } from '../server/kanji/strokes.ts'
import { canStoreFrameSequence, planSparseFrames, shouldRenderSparseVideo } from '../server/render/sparse-video.ts'
import { timing } from '../server/timeline.ts'
import { defaultTheme } from '../shared/contracts.ts'

// Start the local API, then run: node scripts/benchmark-render.mjs <baseline-renderer.ts>
// Reuse a completed baseline after a candidate failure: node scripts/benchmark-render.mjs --reuse-baseline <baseline.mp4> <elapsed-seconds>
// Repeat only the baseline against an existing fixture: node scripts/benchmark-render.mjs --repeat-baseline <baseline.mp4> [baseline-renderer.ts]
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputRoot = join(root, 'output', '.benchmark')
const assetsDir = join(root, 'data', 'assets')
const origin = 'http://127.0.0.1:3001'
const repeatBaseline = process.argv[2] === '--repeat-baseline' ? resolve(process.argv[3] ?? '') : null
const baseline = resolve((repeatBaseline ? process.argv[4] : process.argv[2]) ?? join(outputRoot, 'baseline-renderer.ts'))
const reusedBaseline = process.argv[2] === '--reuse-baseline'
  ? { label: 'baseline', destination: resolve(process.argv[3] ?? ''), elapsedSeconds: Number(process.argv[4]) }
  : null
const optimized = join(root, 'server', 'render', 'render-video.ts')
const fps = 30
const seconds = 10
const size = { width: 1080, height: 1920 }
const sampleRate = 48000
const question = { duration: 2, frequency: 397 }
const answer = { duration: 1.2, frequency: 911 }
const sceneTiming = timing(seconds, 5, fps, question.duration, answer.duration)
const reveal = sceneTiming.revealFrame
const revealSeconds = reveal / fps
const verifyFrames = [0, 90, reveal - 2, reveal - 1, reveal, reveal + 1, sceneTiming.durationFrames - 1]
const executable = (type) => RenderInternals.getExecutablePath({ type, binariesDirectory: null, indent: false, logLevel: 'warn' })
const ffmpeg = executable('ffmpeg')
const ffprobe = executable('ffprobe')

function wave({ duration, frequency }) {
  const count = Math.round(duration * sampleRate)
  const header = Buffer.alloc(44 + count * 2)
  header.write('RIFF', 0)
  header.writeUInt32LE(header.length - 8, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(count * 2, 40)
  for (let index = 0; index < count; index++) {
    const fade = Math.min(1, index / 288, (count - index - 1) / 288)
    header.writeInt16LE(Math.round(9000 * fade * Math.sin(2 * Math.PI * frequency * index / sampleRate)), 44 + index * 2)
  }
  return header
}

async function waitForQueue() {
  const deadline = Date.now() + 15 * 60_000
  let announced = false
  while (Date.now() < deadline) {
    const response = await fetch(origin + '/api/render/jobs', { signal: AbortSignal.timeout(3500) }).catch(() => null)
    if (!response?.ok) return
    const jobs = await response.json()
    const active = jobs.some(({ status }) => ['pending', 'preparing', 'generating-audio', 'rendering'].includes(status))
    if (!active) return
    if (!announced) {
      console.log('Waiting for the existing local render queue to finish.')
      announced = true
    }
    await delay(4000)
  }
  throw new Error('The existing queue is still active after 15 minutes.')
}

async function takeOutput(command, argumentsList) {
  const child = spawn(command, argumentsList, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const stdout = []
  const stderr = []
  child.stdout.on('data', chunk => stdout.push(chunk))
  child.stderr.on('data', chunk => stderr.push(chunk))
  const [status] = await once(child, 'close')
  assert.equal(status, 0, Buffer.concat(stderr).toString())
  return Buffer.concat(stdout)
}

async function stageAudio(content, staged) {
  const name = createHash('sha256').update(content).digest('hex') + '.wav'
  const path = join(assetsDir, name)
  try {
    await writeFile(path, content, { flag: 'wx' })
    staged.push(path)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    assert(content.equals(await readFile(path)), 'Existing benchmark asset did not match its hash')
  }
  const url = origin + '/api/assets/' + name
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
  assert(response.ok, 'Start the local API on 127.0.0.1:3001 to serve the benchmark WAV files')
  assert(content.equals(Buffer.from(await response.arrayBuffer())), 'The API served different benchmark audio')
  return url
}

function detectedTone(pcm, frequency) {
  const window = sampleRate / 100
  const windows = []
  for (let offset = 0; offset + window <= pcm.length / 2; offset += window) {
    let cos = 0
    let sin = 0
    for (let sample = 0; sample < window; sample++) {
      const value = pcm.readInt16LE((offset + sample) * 2) / 32768
      const angle = 2 * Math.PI * frequency * sample / sampleRate
      cos += value * Math.cos(angle)
      sin += value * Math.sin(angle)
    }
    if (2 * Math.hypot(cos, sin) / window > 0.12) windows.push(offset / sampleRate)
  }
  assert(windows.length, 'Expected tone was not detected: ' + frequency)
  return { start: windows[0], end: Number((windows.at(-1) + 0.01).toFixed(3)), windows: windows.length }
}

function greenFraction(frame) {
  let pixels = 0
  for (let index = 0; index < frame.length; index += 3) {
    const [red, green, blue] = [frame[index], frame[index + 1], frame[index + 2]]
    if (green > red + 18 && green > blue + 16) pixels++
  }
  return pixels / (frame.length / 3)
}

function meanAbsoluteDifference(first, second) {
  let difference = 0
  for (let index = 0; index < first.length; index++) difference += Math.abs(first[index] - second[index])
  return difference / first.length
}

function wavPcm(wav) {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  for (let offset = 12; offset + 8 <= wav.length;) {
    const chunk = wav.toString('ascii', offset, offset + 4)
    const length = wav.readUInt32LE(offset + 4)
    if (chunk === 'data') return wav.subarray(offset + 8, Math.min(wav.length, offset + 8 + length))
    offset += 8 + length + (length % 2)
  }
  throw new Error('Decoded WAV did not contain PCM samples')
}

async function verifyFile(path) {
  const ffprobeOutput = await takeOutput(ffprobe, [
    '-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', path,
  ])
  const { streams, format } = JSON.parse(ffprobeOutput)
  const video = streams.find(stream => stream.codec_type === 'video')
  const audio = streams.find(stream => stream.codec_type === 'audio')
  assert(video && audio, 'Both MP4 streams are required')
  const [numerator, denominator] = video.avg_frame_rate.split('/').map(Number)
  assert.equal(numerator / denominator, fps)
  assert.equal(video.width, size.width)
  assert.equal(video.height, size.height)
  assert.equal(Number(video.nb_read_frames), sceneTiming.durationFrames)
  assert.equal(video.codec_name, 'h264')
  assert.equal(audio.codec_name, 'aac')
  assert(Math.abs(Number(format.duration) - seconds) <= 1 / fps, 'Unexpected MP4 duration')

  const wav = await takeOutput(ffmpeg, [
    '-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1',
  ])
  const pcm = wavPcm(wav)
  const audioQuestion = detectedTone(pcm, question.frequency)
  const audioAnswer = detectedTone(pcm, answer.frequency)
  assert(audioQuestion.start <= 1 / fps, 'Question audio must start at frame 0')
  assert(Math.abs(audioQuestion.end - question.duration) <= 1 / fps, 'Question audio was truncated or stretched')
  assert(Math.abs(audioAnswer.start - revealSeconds) <= 0.011, 'Answer audio must start at reveal')
  assert(Math.abs(audioAnswer.end - revealSeconds - answer.duration) <= 1 / fps, 'Answer audio was truncated or stretched')
  assert(audioQuestion.end <= audioAnswer.start, 'Question and answer audio overlap')
  let outsidePeak = 0
  for (let index = 0; index < pcm.length / 2; index++) {
    const second = index / sampleRate
    if ((second >= audioQuestion.end + 0.03 && second <= audioAnswer.start - 0.03) || second >= audioAnswer.end + 0.03) {
      outsidePeak = Math.max(outsidePeak, Math.abs(pcm.readInt16LE(index * 2)) / 32768)
    }
  }
  assert(outsidePeak < 0.015, 'Unexpected audio outside the question and answer windows')

  const frameBytes = 270 * 480 * 3
  const frames = []
  for (const frame of verifyFrames) {
    const rgb = await takeOutput(ffmpeg, [
      '-v', 'error', '-ss', (frame / fps).toFixed(9), '-i', path, '-an', '-frames:v', '1', '-vf', 'scale=270:480',
      '-pix_fmt', 'rgb24', '-c:v', 'rawvideo', '-f', 'image2pipe', 'pipe:1',
    ])
    assert.equal(rgb.length, frameBytes, 'Failed to decode frame ' + frame)
    frames.push(rgb)
  }
  const greens = frames.map(greenFraction)
  assert(greens[4] - greens[3] > 0.001, 'Answer must turn green precisely at reveal')
  assert(greens[5] - greens[3] > 0.001)
  assert(greens[6] - greens[3] > 0.001)
  return {
    frames,
    metadata: {
      width: video.width, height: video.height, fps: numerator / denominator, frames: Number(video.nb_read_frames),
      duration: Number(format.duration), videoCodec: video.codec_name, audioCodec: audio.codec_name, bytes: Number(format.size),
      audioQuestion, audioAnswer, outsidePeak, revealFrame: reveal, sampledFrames: verifyFrames, greenFraction: greens,
    },
  }
}

async function benchmark(label, filename, dir, fixture, sharedBundle) {
  const { VideoRenderer } = await import(pathToFileURL(filename).href)
  const renderer = new VideoRenderer(root)
  assert.equal(typeof renderer.getBundle, 'function', 'Benchmark needs both renderers to expose the same internal bundle warmup')
  // Keep composition source and asset bytes identical even if a live editor saves during the benchmark.
  if (sharedBundle) renderer.getBundle = async () => sharedBundle
  const bundle = await renderer.getBundle()
  const destination = join(dir, label + '.mp4')
  console.log('Rendering ' + label + ' with a warm bundle.')
  const started = performance.now()
  let last = -1
  await renderer.render(structuredClone(fixture), destination, AbortSignal.timeout(12 * 60_000), progress => {
    const percent = Math.floor(progress * 10) * 10
    if (percent > last) {
      last = percent
      console.log(label + ' ' + percent + '%')
    }
  })
  const elapsedSeconds = (performance.now() - started) / 1000
  console.log(label + ' completed in ' + elapsedSeconds.toFixed(2) + ' seconds.')
  return { label, elapsedSeconds, destination, bundle }
}

if (reusedBaseline) {
  assert(reusedBaseline.elapsedSeconds > 0, 'Pass the previously measured baseline time in seconds')
} else {
  await readFile(baseline)
}
await mkdir(outputRoot, { recursive: true })
const dir = await mkdtemp(join(outputRoot, 'run-'))
const word = '自然'
const strokes = await Promise.all([...word].map(async character => {
  const unicode = character.codePointAt(0).toString(16).padStart(5, '0')
  const paths = extractStrokePaths(await readFile(join(root, 'public', 'kanjivg', unicode + '.svg'), 'utf8'), unicode)
  assert(paths.length, 'Bundled KanjiVG is required for ' + character)
  return { character, paths }
}))
const audioFiles = { '/question.wav': wave(question), '/answer.wav': wave(answer) }
await Promise.all(Object.entries(audioFiles).map(([name, content]) => writeFile(join(dir, name.slice(1)), content)))
const staged = []
try {
  await mkdir(assetsDir, { recursive: true })
  const questionAudio = await stageAudio(audioFiles['/question.wav'], staged)
  const answerAudio = await stageAudio(audioFiles['/answer.wav'], staged)
  const fixture = {
    config: {
      videoCount: 1, words: [word], secondsPerQuestion: seconds, countdownSeconds: 5,
      optionsCount: 3, questionText: 'これはなんですか？', strokeAnimation: true, answerVoice: true, voiceEnabled: true,
      theme: { ...defaultTheme, backgroundMusic: '', countdownSound: '', correctSound: '' },
      resolution: size, fps, removeDuplicates: false, outputFileName: 'Render_Benchmark',
    },
    scenes: [{
      ...sceneTiming, strokes, questionAudio, answerAudio,
      question: {
        id: 'benchmark-shizen',
        word: { id: 'benchmark-shizen', kanji: word, reading: 'しぜん', meaning: 'Thiên nhiên', characters: [...word] },
        options: ['しま', 'しぜん', 'もり'], correctIndex: 1, needsReview: false,
      },
    }],
  }
  await writeFile(join(dir, 'fixture.json'), JSON.stringify(fixture, null, 2))
  const framePlan = planSparseFrames(fixture.scenes, fixture.config.strokeAnimation)
  assert(shouldRenderSparseVideo(fixture), 'Benchmark fixture must select the sparse path')
  assert(await canStoreFrameSequence(tmpdir(), { ...size, durationInFrames: framePlan.totalFrames }), 'Sparse frame sequence needs more temporary disk space')
  await waitForQueue()
  const earlierBaseline = repeatBaseline ?? reusedBaseline?.destination
  if (earlierBaseline) {
    const original = JSON.parse(await readFile(join(dirname(earlierBaseline), 'fixture.json'), 'utf8'))
    assert.deepEqual(fixture, original, 'The saved baseline fixture differs from the current fixture')
  }
  const baselineResult = reusedBaseline ?? await benchmark('baseline', baseline, dir, fixture)
  const report = {
    fixture: { word, duration: seconds, fps, size, question, answer, strokeCounts: strokes.map(({ paths }) => paths.length) },
    frameCapturePlan: { baseline: framePlan.totalFrames, optimized: framePlan.frames.length },
  }
  const resultDetails = ({ label, elapsedSeconds, destination }) => ({ label, elapsedSeconds, destination })
  let results
  if (repeatBaseline) {
    const before = await verifyFile(baselineResult.destination)
    results = { ...report, baseline: { ...resultDetails(baselineResult), ...before.metadata } }
  } else {
    const optimizedResult = await benchmark('optimized', optimized, dir, fixture, baselineResult.bundle)
    const [before, after] = await Promise.all([verifyFile(baselineResult.destination), verifyFile(optimizedResult.destination)])
    const visualMeanAbsoluteDifference = before.frames.map((frame, index) => meanAbsoluteDifference(frame, after.frames[index]))
    for (const error of visualMeanAbsoluteDifference) assert(error <= 3, 'Optimized frames differ perceptibly from baseline')
    results = {
      ...report,
      sharedBundle: Boolean(baselineResult.bundle),
      baseline: { ...resultDetails(baselineResult), ...before.metadata },
      optimized: { ...resultDetails(optimizedResult), ...after.metadata },
      visualMeanAbsoluteDifference,
      speedup: baselineResult.elapsedSeconds / optimizedResult.elapsedSeconds,
    }
  }
  await writeFile(join(dir, 'report.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
} finally {
  await Promise.all(staged.map(path => rm(path, { force: true })))
}

