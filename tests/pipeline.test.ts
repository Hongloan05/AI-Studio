import assert from 'node:assert/strict'
import {cp, mkdir, mkdtemp, rm} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {toWave, wavDuration} from '../server/audio.ts'
import {timing} from '../server/timeline.ts'

let pipeline: typeof import('../server/pipeline.ts')
const project = fileURLToPath(new URL('../', import.meta.url))
const fixtureParent = join(project, 'data', 'jobs')
let fixture: string

test.before(async () => {
  await mkdir(fixtureParent, {recursive: true})
  fixture = await mkdtemp(join(fixtureParent, 'kanji-pipeline-'))
  const strokes = [...'森島自然暑'].map((character) =>
    'public/kanjivg/' + character.codePointAt(0)!.toString(16).padStart(5, '0') + '.svg')
  await Promise.all(['server', 'shared', 'data/kanji.seed.json', ...strokes].map(async (item) => {
    const target = join(fixture, item)
    await mkdir(dirname(target), {recursive: true})
    await cp(join(project, item), target, {recursive: true})
  }))
  pipeline = await import(pathToFileURL(join(fixture, 'server/pipeline.ts')).href) as typeof pipeline
})

test.after(async () => {
  if (!fixture) return
  assert.equal(dirname(fixture), fixtureParent)
  await rm(fixture, {recursive: true, force: true})
})

test('one prompt keeps word order, repeated words, and fixed frame count', async () => {
  const result = await pipeline.analyzePrompt('Tạo video mỗi câu 10s từ 森, 島, 自然, ,暑い, 暑い')
  assert.equal(result.config.videoCount, 1)
  assert.deepEqual(result.questions.map(({word}) => word.kanji), ['森', '島', '自然', '暑い', '暑い'])
  assert.equal(result.questions.length * timing(result.config.secondsPerQuestion, 5, 30).durationFrames, 1500)
  pipeline.validateAnalysis(result)
})

test('explicit durations and split produce the requested compositions', async () => {
  const single = await pipeline.analyzePrompt('Tạo video từ 森, 島, 自然, mỗi câu 12s')
  assert.equal(single.questions.length * single.config.secondsPerQuestion, 36)
  const batch = await pipeline.analyzePrompt('Tạo 2 video từ 森, 島, 自然, 暑い, mỗi video 2 câu, mỗi câu 10s')
  batch.config.voiceEnabled = false
  assert.equal(batch.config.strokeAnimation, false)
  assert.equal(batch.config.videoCount, 2)
  pipeline.validateAnalysis(batch)
  const [plainFirst, plainSecond] = await Promise.all([pipeline.prepareVideo(batch, 0), pipeline.prepareVideo(batch, 1)])
  assert.equal(plainFirst.config.theme.countdownSound, '/sfx/countdown-tick.wav')
  assert.equal(plainFirst.config.theme.correctSound, '/sfx/correct-ting.wav')
  for (const video of [plainFirst, plainSecond]) {
    assert.equal(video.scenes.reduce((n, s) => n + s.durationFrames, 0), 600)
    assert.ok(video.scenes.every((scene) => scene.strokes.length === 0))
  }
  const withStrokes = {...batch, config: {...batch.config, strokeAnimation: true}}
  const [, second] = await Promise.all([pipeline.prepareVideo(withStrokes, 0), pipeline.prepareVideo(withStrokes, 1)])
  assert.deepEqual(second.scenes[0].strokes.map(({character}) => character), ['自', '然'])
  assert.ok(second.scenes[0].strokes.every(({paths}) => paths.length))
  assert.equal(second.scenes[0].question.word.reading, 'しぜん')
  assert.ok(second.scenes[1].strokes[0].paths.length)
  assert.deepEqual(second.scenes[1].strokes[1], {character: 'い', paths: []})
  assert.equal(second.scenes[1].question.word.reading, 'あつい')
})

test('PCM wrapping records real sample frames and timeline starts answer after countdown', () => {
  const wav = toWave(Buffer.alloc(48000 * 2), 'audio/L16;rate=24000;codec=pcm')
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(24), 24000)
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wavDuration(wav), 2)
  assert.deepEqual(timing(10, 5, 30, wavDuration(wav), 1.4), {
    durationFrames: 300, countdownStartFrame: 60, revealFrame: 210,
  })
  assert.deepEqual(timing(10, 5, 30, 2, 2.5, '森', 0.35), {
    durationFrames: 300, countdownStartFrame: 60, revealFrame: 210,
  })
  assert.throws(() => timing(10, 5, 30, 2, 2.75, '森', 0.35), {code: 'TIMELINE_TOO_SHORT'})
  assert.throws(() => timing(10, 5, 30, 2, 3.1), {code: 'TIMELINE_TOO_SHORT'})
  assert.throws(() => toWave(Buffer.alloc(3), 'audio/L16'), {code: 'TTS_FAILED'})
})
