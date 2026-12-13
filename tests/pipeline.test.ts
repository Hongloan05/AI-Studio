import assert from 'node:assert/strict'
import {cp, mkdir, mkdtemp, rm} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {toWave, wavDuration} from '../server/audio.ts'
import {timing} from '../server/timeline.ts'

let pipeline: typeof import('../server/pipeline.ts')
let settingsModule: typeof import('../server/settings.ts')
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
  settingsModule = await import(pathToFileURL(join(fixture, 'server/settings.ts')).href) as typeof settingsModule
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

test('unknown pure kana words resolve offline and unknown kanji batch-resolve ready to render', async (context) => {
  const kanaResult = await pipeline.analyzePrompt('Tạo video từ さくら, コーヒー')
  assert.deepEqual(kanaResult.questions.map(q => [q.word.kanji, q.word.reading, q.needsReview]), [
    ['さくら', 'さくら', false],
    ['コーヒー', 'こーひー', false],
  ])
  pipeline.validateAnalysis(kanaResult)

  if (process.platform !== 'win32') return
  await settingsModule.saveSettings({textModel: 'gemini-3.5-flash-lite', apiKey: 'test-only-placeholder-key'})
  context.after(async () => {
    await settingsModule.removeKey()
  })
  let geminiCalls = 0
  context.mock.method(globalThis, 'fetch', async () => {
    geminiCalls++
    return Response.json({
      id: 'batch-test',
      status: 'completed',
      steps: [{
        type: 'model_output',
        content: [{
          type: 'text',
          text: JSON.stringify({
            items: [
              {kanji: '桜', reading: 'サクラ', meaning: 'Hoa anh đào', alternateReadings: ['おう'], uncertain: false},
              {kanji: '龍', reading: 'りゅう', meaning: 'Rồng', alternateReadings: ['たつ'], uncertain: true},
            ],
          }),
        }],
      }],
    })
  })

  const kanjiResult = await pipeline.analyzePrompt('Tạo video từ 桜, 龍, 森')
  assert.equal(geminiCalls, 1)
  assert.deepEqual(kanjiResult.questions.map(q => [q.word.kanji, q.word.reading, q.needsReview]), [
    ['桜', 'さくら', false],
    ['龍', 'りゅう', false],
    ['森', 'もり', false],
  ])
  pipeline.validateAnalysis(kanjiResult)
})

test('duration prompt without per-question sets countdownSeconds and pads secondsPerQuestion safely', async () => {
  const oneTen = await pipeline.analyzePrompt('tạo video với 1 câu kéo dài 10s')
  assert.equal(oneTen.questions.length, 1)
  assert.equal(oneTen.config.countdownSeconds, 10)
  assert.equal(oneTen.config.secondsPerQuestion, 15)
  pipeline.validateAnalysis(oneTen)

  const twoEightSilent = await pipeline.analyzePrompt('tạo video với 2 câu kéo dài 8s, tắt giọng đọc')
  assert.equal(twoEightSilent.questions.length, 2)
  assert.equal(twoEightSilent.config.voiceEnabled, false)
  assert.equal(twoEightSilent.config.countdownSeconds, 8)
  assert.equal(twoEightSilent.config.secondsPerQuestion, 10)
  pipeline.validateAnalysis(twoEightSilent)
  const prepared = await pipeline.prepareVideo(twoEightSilent, 0)
  assert.deepEqual(prepared.scenes.map(s => [s.durationFrames, s.countdownStartFrame, s.revealFrame]), [
    [300, 0, 240],
    [300, 0, 240],
  ])

  const explicitWords = await pipeline.analyzePrompt('tạo video từ 森, 島 kéo dài 12s')
  assert.deepEqual(explicitWords.questions.map(q => q.word.kanji), ['森', '島'])
  assert.equal(explicitWords.config.countdownSeconds, 12)
  assert.equal(explicitWords.config.secondsPerQuestion, 17)
})

test('Gemini prompt fallback also keeps countdownSeconds padded safely', async (context) => {
  if (process.platform !== 'win32') return
  await settingsModule.saveSettings({textModel: 'gemini-3.5-flash-lite', apiKey: 'test-only-placeholder-key'})
  context.after(async () => {
    await settingsModule.removeKey()
  })
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    id: 'prompt-test',
    status: 'completed',
    steps: [{
      type: 'model_output',
      content: [{
        type: 'text',
        text: JSON.stringify({videoCount: 1, words: ['森'], countdownSeconds: 9, secondsPerQuestion: 9}),
      }],
    }],
  }))
  const aiTopic = await pipeline.analyzePrompt('tạo video 1 câu chủ đề thiên nhiên kéo dài 9s')
  assert.equal(aiTopic.config.countdownSeconds, 9)
  assert.equal(aiTopic.config.secondsPerQuestion, 14)
})

test('per-video prompts preserve unequal slices across prepareVideo and Gemini videoGroups', async (context) => {
  const result = await pipeline.analyzePrompt('yêu cầu tạo 2 video với video 1: là chữ 森, 島, video là chữ 自然')
  result.config.voiceEnabled = false
  assert.equal(result.config.videoCount, 2)
  assert.deepEqual(result.config.videoQuestionCounts, [2, 1])
  pipeline.validateAnalysis(result)
  const [first, second] = await Promise.all([pipeline.prepareVideo(result, 0), pipeline.prepareVideo(result, 1)])
  assert.deepEqual(first.scenes.map(s => s.question.word.kanji), ['森', '島'])
  assert.deepEqual(second.scenes.map(s => s.question.word.kanji), ['自然'])

  if (process.platform !== 'win32') return
  await settingsModule.saveSettings({textModel: 'gemini-3.5-flash-lite', apiKey: 'test-only-placeholder-key'})
  context.after(async () => {
    await settingsModule.removeKey()
  })
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    id: 'groups-test',
    status: 'completed',
    steps: [{
      type: 'model_output',
      content: [{
        type: 'text',
        text: JSON.stringify({videoGroups: [['森'], ['島', '自然']]}),
      }],
    }],
  }))
  const aiGroups = await pipeline.analyzePrompt('tạo 2 video chủ đề thiên nhiên: video 1 một câu, video 2 hai câu')
  assert.equal(aiGroups.config.videoCount, 2)
  assert.deepEqual(aiGroups.config.videoQuestionCounts, [1, 2])
  assert.deepEqual(aiGroups.questions.map(q => q.word.kanji), ['森', '島', '自然'])
})

test('automatic saved-key text model cache avoids re-probing failed models across consecutive calls', async (context) => {
  if (process.platform !== 'win32') return
  await settingsModule.saveSettings({textModel: '', apiKey: 'test-cache-key-unique-01'})
  context.after(async () => {
    await settingsModule.removeKey()
  })

  const calls: string[] = []
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'GET') {
      calls.push('GET:/models')
      return Response.json({models: [
        {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent']},
      ]})
    }
    const body = await request.json()
    calls.push(`POST:${body.model}`)
    if (body.model === 'gemini-4-hydrogen') {
      return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
    }
    if (body.input.startsWith('[')) {
      return Response.json({
        id: 'vocab',
        status: 'completed',
        steps: [{type: 'model_output', content: [{type: 'text', text: JSON.stringify({
          items: [{kanji: '桜', reading: 'さくら', meaning: 'Hoa anh đào', alternateReadings: [], uncertain: false}],
        })}]}],
      })
    }
    return Response.json({
      id: 'prompt',
      status: 'completed',
      steps: [{type: 'model_output', content: [{type: 'text', text: JSON.stringify({videoGroups: [['桜']]} )}]}],
    })
  })

  const analyzed = await pipeline.analyzePrompt('tạo 1 video từ chữ mới桜')
  assert.equal(analyzed.questions[0].word.kanji, '桜')
  // First step gets catalog + fails gemini-4-hydrogen -> succeeds on gemini-3.5-flash-lite;
  // Second step (unknown vocabulary) reuses BOTH cached catalog AND gemini-3.5-flash-lite directly!
  assert.deepEqual(calls, [
    'GET:/models',
    'POST:gemini-4-hydrogen',
    'POST:gemini-3.5-flash-lite',
    'POST:gemini-3.5-flash-lite',
  ])
})

test('timing trims dead silence after answer voice using questionGapSeconds', () => {
  // 15s max question, 5s countdown, 1.2s question voice, 0.35s sfx delay, 1.2s answer voice, 0.5s post-answer gap:
  // countdownStart = 36, revealFrame = 186, end = 186 + 11 + 36 + 15 = 248 frames (8.27s instead of 15s)
  const tightened = timing(15, 5, 30, 1.2, 1.2, '森', 0.35, 0.5)
  assert.deepEqual(tightened, {
    durationFrames: 248,
    countdownStartFrame: 36,
    revealFrame: 186,
  })
})
