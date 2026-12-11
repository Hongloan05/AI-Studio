import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {getVideoMetadata} from '@remotion/renderer'
import type {Scene, Theme, VideoProps} from '../shared/contracts.ts'
import {defaultTheme} from '../shared/contracts.ts'
import {buildAudioTimeline} from '../shared/audio-timeline.ts'
import {toWave} from '../server/audio.ts'
import {runFfmpeg} from '../server/render/ffmpeg.ts'

const sampleRate = 48_000
const fps = 30
const baseScene: Scene = {
  question: {id: 'q', word: {id: 'word', kanji: '森', reading: 'もり', meaning: 'Rừng', characters: ['森']},
    options: ['もり', 'しま'], correctIndex: 0, needsReview: false},
  strokes: [], durationFrames: 90, countdownStartFrame: 15, revealFrame: 51,
}

function videoProps(theme: Partial<Theme>, scenes: Scene[]): VideoProps {
  return {config: {
    videoCount: 1, words: ['森'], secondsPerQuestion: 3, countdownSeconds: 1.2, optionsCount: 2,
    questionText: 'これはなんですか？', strokeAnimation: true, answerVoice: true, voiceEnabled: true,
    theme: {...defaultTheme, ...theme}, resolution: {width: 240, height: 240}, fps, removeDuplicates: false, outputFileName: 'test',
  }, scenes}
}

test('audio cue plan trims fractional countdown ticks, delays answer voice after correct sfx, and translates two scenes on the frame grid', () => {
  const video = videoProps({countdownSound: 'tick', correctSound: 'correct', backgroundMusic: 'music'}, [
    {...baseScene, questionAudio: 'question', answerAudio: 'first'}, {...baseScene, questionAudio: 'question', answerAudio: 'second'},
  ])
  const {durationFrames, cues} = buildAudioTimeline(video)
  assert.equal(durationFrames, 180)
  assert.deepEqual(cues.map(({kind, startFrame, endFrame, loop}) => [kind, startFrame, endFrame, loop]), [
    ['question', 0, 51, false], ['answer', 62, 90, false], ['tick', 15, 45, false], ['tick', 45, 51, false], ['correct', 51, 90, false],
    ['question', 90, 141, false], ['answer', 152, 180, false], ['tick', 105, 135, false], ['tick', 135, 141, false], ['correct', 141, 180, false],
    ['music', 0, 180, true],
  ])
  const withoutCorrect = buildAudioTimeline(videoProps({countdownSound: '', correctSound: '', backgroundMusic: ''}, [
    {...baseScene, questionAudio: 'question', answerAudio: 'first'},
  ]))
  assert.deepEqual(withoutCorrect.cues.map(({kind, startFrame, endFrame}) => [kind, startFrame, endFrame]), [
    ['question', 0, 51], ['answer', 51, 90],
  ])
})

function tone(frequency: number, seconds: number, soundSeconds = seconds) {
  const frames = Math.round(seconds * sampleRate)
  const bytes = Buffer.alloc(frames * 4)
  for (let frame = 0; frame < Math.round(soundSeconds * sampleRate); frame++) {
    const sample = Math.round(13000 * Math.sin(2 * Math.PI * frequency * frame / sampleRate))
    bytes.writeInt16LE(sample, frame * 4)
    bytes.writeInt16LE(sample, frame * 4 + 2)
  }
  return toWave(bytes, 'audio/pcm;rate=48000;channels=2')
}

function amplitude(samples: Buffer, frequency: number, from: number, to: number) {
  let real = 0
  let imaginary = 0
  const start = Math.round(from * sampleRate)
  const end = Math.round(to * sampleRate)
  for (let frame = start; frame < end; frame++) {
    const angle = 2 * Math.PI * frequency * frame / sampleRate
    const sample = samples.readInt16LE(frame * 4) / 32768
    real += sample * Math.cos(angle)
    imaginary += sample * Math.sin(angle)
  }
  return 2 * Math.hypot(real, imaginary) / (end - start)
}

test('mux preserves video packets and mixes voice, effects and looped music at scene boundaries', async context => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const fixtures = join(root, 'data', 'jobs')
  await mkdir(fixtures, {recursive: true})
  const fixture = await mkdtemp(join(fixtures, '.kanji-mux-test-'))
  context.after(async () => {
    assert.equal(dirname(fixture), fixtures)
    await rm(fixture, {recursive: true, force: true})
  })

  for (const path of ['shared/contracts.ts', 'shared/audio-timeline.ts', 'server/core.ts', 'server/audio.ts',
    'server/settings.ts', 'server/ai/gemini.ts', 'server/ai/gemini-error.ts', 'server/render/ffmpeg.ts', 'server/render/render-audio.ts',
    'public/sfx/countdown-tick.wav', 'public/sfx/correct-ting.wav']) {
    const destination = join(fixture, path)
    await mkdir(dirname(destination), {recursive: true})
    await copyFile(join(root, path), destination)
  }
  const assets = join(fixture, 'data', 'assets')
  await mkdir(assets, {recursive: true})
  async function asset(bytes: Buffer) {
    const name = createHash('sha256').update(bytes).digest('hex') + '.wav'
    await writeFile(join(assets, name), bytes)
    return '/api/assets/' + name
  }

  const [question, first, second, countdownSound, correctSound, backgroundMusic] = await Promise.all([
    asset(tone(310, 0.45)), asset(tone(510, 1.6)), asset(tone(705, 0.5)),
    asset(tone(950, 1.4)), asset(tone(1250, 0.35)), asset(tone(1500, 0.25, 0.12)),
  ])
  const video = videoProps({countdownSound, correctSound, backgroundMusic, questionVolume: 0.5, answerVolume: 0.75,
    effectVolume: 0.3, musicVolume: 0.2}, [
    {...baseScene, questionAudio: question, answerAudio: first}, {...baseScene, questionAudio: question, answerAudio: second},
  ])
  const signal = context.signal
  const silent = join(fixture, 'silent.mp4')
  const output = join(fixture, 'mixed.mp4')
  const picture = join(fixture, 'black.bmp')
  const bmp = Buffer.alloc(54 + 240 * 240 * 3)
  bmp.write('BM', 0)
  bmp.writeUInt32LE(bmp.length, 2)
  bmp.writeUInt32LE(54, 10)
  bmp.writeUInt32LE(40, 14)
  bmp.writeInt32LE(240, 18)
  bmp.writeInt32LE(240, 22)
  bmp.writeUInt16LE(1, 26)
  bmp.writeUInt16LE(24, 28)
  await writeFile(picture, bmp)
  await runFfmpeg(['-v', 'error', '-loop', '1', '-framerate', String(fps), '-i', picture, '-t', '6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-n', silent], signal)
  const {muxVideoAudio} = await import(pathToFileURL(join(fixture, 'server/render/render-audio.ts')).href) as typeof import('../server/render/render-audio.ts')
  const progress: number[] = []
  await muxVideoAudio(silent, video, output, signal, value => progress.push(value))
  const metadata = await getVideoMetadata(output, {logLevel: 'warn'})
  assert.equal(metadata.audioCodec, 'aac')
  assert.equal(metadata.codec, 'h264')
  assert.equal(metadata.fps, fps)
  assert.ok(Math.abs(metadata.durationInSeconds! - 6) < 1 / fps)
  assert.equal(progress.at(-1), 1)

  const videoHash = async (path: string) => {
    const track = path + '.h264'
    await runFfmpeg(['-v', 'error', '-i', path, '-map', '0:v:0', '-c:v', 'copy', '-f', 'h264', '-n', track], signal)
    return createHash('sha256').update(await readFile(track)).digest('hex')
  }
  assert.equal(await videoHash(output), await videoHash(silent))

  const samplesFile = join(fixture, 'check.wav')
  await runFfmpeg(['-v', 'error', '-i', output, '-map', '0:a:0', '-f', 'wav', '-c:a', 'pcm_s16le', '-n', samplesFile], signal)
  const decoded = await readFile(samplesFile)
  const dataHeader = decoded.indexOf('data', 12)
  assert.ok(dataHeader > 0)
  const samples = decoded.subarray(dataHeader + 8, dataHeader + 8 + decoded.readUInt32LE(dataHeader + 4))
  assert.ok(amplitude(samples, 310, 0.12, 0.2) > 0.16)
  assert.ok(amplitude(samples, 950, 0.65, 0.75) > 0.08)
  assert.ok(amplitude(samples, 950, 1.55, 1.65) > 0.08)
  assert.ok(amplitude(samples, 950, 1.77, 1.9) < 0.015)
  assert.ok(amplitude(samples, 510, 1.77, 1.9) < 0.015)
  assert.ok(amplitude(samples, 1250, 1.77, 1.9) > 0.08)
  assert.ok(amplitude(samples, 510, 2.15, 2.28) > 0.24)
  assert.ok(amplitude(samples, 510, 3.12, 3.2) < 0.02)
  assert.ok(amplitude(samples, 310, 3.12, 3.2) > 0.16)
  assert.ok(amplitude(samples, 705, 5.15, 5.25) > 0.24)
  assert.ok(amplitude(samples, 1500, 0.03, 0.09) > 0.05)
  assert.ok(amplitude(samples, 1500, 0.17, 0.22) < 0.02)
  assert.ok(amplitude(samples, 1500, 0.28, 0.34) > 0.05)
  assert.ok(amplitude(samples, 1500, 3.03, 3.09) > 0.05)

  const defaultSfxOutput = join(fixture, 'default-sfx.mp4')
  await muxVideoAudio(silent, videoProps({}, [baseScene]), defaultSfxOutput, signal)
  const defaultSfxMeta = await getVideoMetadata(defaultSfxOutput, {logLevel: 'warn'})
  assert.equal(defaultSfxMeta.audioCodec, 'aac')

  const foreignAudio = videoProps({backgroundMusic: 'http://127.0.0.1:3999/media.wav'}, [baseScene, baseScene])
  await assert.rejects(muxVideoAudio(silent, foreignAudio, join(fixture, 'blocked.mp4'), signal), {code: 'INVALID_AUDIO_SOURCE'})

  const cancellation = new AbortController()
  const reason = new Error('cancel test')
  const canceledVideo = join(fixture, 'canceled.mp4')
  await assert.rejects(muxVideoAudio(silent, video, canceledVideo, cancellation.signal, () => cancellation.abort(reason)),
    error => error === reason)
  await assert.rejects(readFile(canceledVideo), {code: 'ENOENT'})
  assert.ok((await readdir(fixture)).every(name => !name.startsWith('.kanji-audio-')))
})
