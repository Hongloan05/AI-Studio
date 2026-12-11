import assert from 'node:assert/strict'
import {copyFile, mkdir, mkdtemp, readFile, rm} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {test} from 'node:test'
import {z} from 'zod'
import {generateStructured, synthesize} from '../server/ai/gemini.ts'
import {toWave, wavDuration} from '../server/audio.ts'
import {defaultSettings} from '../server/settings.ts'

test('structured Gemini text passes through Zod before use', async (context) => {
  const schema = z.object({
    reading: z.string().min(1).max(40).regex(/^[\p{Script=Hiragana}]+$/u),
    items: z.array(z.string()).min(1).max(200).optional(),
  })
  let reading = 'もり'
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    assert.match(request.url, /\/interactions$/)
    const body = await request.json()
    assert.equal(body.store, false)
    assert.equal(body.response_format.mime_type, 'application/json')
    assert.equal(body.response_format.schema.properties.reading.type, 'string')
    assert.equal(body.response_format.schema.properties.reading.pattern, undefined)
    assert.equal(body.response_format.schema.properties.reading.minLength, undefined)
    assert.equal(body.response_format.schema.properties.reading.maxLength, undefined)
    assert.equal(body.response_format.schema.properties.items.minItems, undefined)
    assert.equal(body.response_format.schema.properties.items.maxItems, undefined)
    return Response.json({status: 'completed', steps: [{
      type: 'model_output', content: [{type: 'text', text: JSON.stringify({reading})}],
    }]})
  })
  const settings = {...defaultSettings, textModel: 'gemini-test-text'}
  assert.deepEqual(await generateStructured(settings, schema, 'Suggest a reading.', '森', 'test-only-key'), {reading})
  reading = '森林'
  await assert.rejects(generateStructured(settings, schema, 'Suggest a reading.', '森', 'test-only-key'), {code: 'INVALID_GEMINI_RESPONSE'})
})

test('Gemini audio is generated once, written as WAV and replayed offline without a key', async context => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const fixtureParent = join(root, 'data', 'jobs')
  await mkdir(fixtureParent, {recursive: true})
  const fixture = await mkdtemp(join(fixtureParent, '.kanji-audio-test-'))
  context.after(async () => {
    assert.equal(dirname(fixture), fixtureParent)
    await rm(fixture, {force: true, recursive: true})
  })

  const modules = ['server/ai/gemini.ts', 'server/ai/gemini-error.ts', 'server/audio.ts', 'server/core.ts', 'server/settings.ts', 'shared/contracts.ts']
  for (const module of modules) {
    const destination = join(fixture, module)
    await mkdir(dirname(destination), {recursive: true})
    await copyFile(join(root, module), destination)
  }

  const requests: Request[] = []
  const pcm = Buffer.alloc(24_000, 0x32)
  let online = true
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init))
    if (!online) throw new Error('Test network disconnected')
    return Response.json({candidates: [{content: {
      role: 'model', parts: [{inlineData: {mimeType: 'audio/L16;rate=24000;codec=pcm', data: pcm.toString('base64')}}],
    }}]})
  })

  const audio = await import(pathToFileURL(join(fixture, 'server/audio.ts')).href) as typeof import('../server/audio.ts')
  const settingsModule = await import(pathToFileURL(join(fixture, 'server/settings.ts')).href) as typeof import('../server/settings.ts')
  const settings = {...settingsModule.defaultSettings, ttsModel: 'gemini-2.test-tts'}
  const text = 'これはなんですか？'
  const fakeKey = 'test-only-placeholder'
  const [first, concurrent] = await Promise.all([
    audio.generateAudio('question', text, settings, false, fakeKey),
    audio.generateAudio('question', text, settings, false, fakeKey),
  ])
  assert.deepEqual(concurrent, first)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /gemini-2\.test-tts:generateContent$/)
  const request = await requests[0].json()
  assert.deepEqual(request.generationConfig.responseModalities, ['AUDIO'])
  assert.match(request.contents[0].parts[0].text, /これはなんですか？/u)
  assert.equal(first.duration, 0.5)
  const wave = await readFile(audio.audioPath('question', first.id))
  assert.equal(wave.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wave.readUInt32LE(24), 24_000)
  assert.deepEqual(wave.subarray(44), pcm)

  online = false
  assert.equal(await settingsModule.getKey(), '')
  assert.deepEqual(await audio.generateAudio('question', text, settings), first)
  assert.deepEqual(await audio.listAudio(), [first])
  await assert.rejects(audio.generateAudio('question', text, {...settings, voiceInstruction: 'Different voice instruction'}), {
    code: 'MISSING_API_KEY',
  })
  assert.equal(requests.length, 1)
})

test('Gemini Interactions sends speech instructions and reads audio from model output steps', async context => {
  const wave = toWave(Buffer.alloc(24_000, 0x32), 'audio/L16;rate=24000')
  const model = 'gemini-3.test-tts'
  const text = 'しぜん。'
  const requests: Request[] = []
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init))
    return Response.json({
      id: 'test-interaction', model, status: 'completed',
      steps: [
        {type: 'user_input', content: [{type: 'text', text}]},
        {type: 'model_output', content: [{type: 'audio', mime_type: 'audio/wav', data: wave.toString('base64')}]},
      ],
    })
  })

  const result = await synthesize(defaultSettings, text, model, 'test-only-placeholder')
  assert.deepEqual(result, {bytes: wave, mime: 'audio/wav'})
  assert.equal(wavDuration(result.bytes), 0.5)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/interactions$/)
  const request = await requests[0].json()
  assert.equal(request.model, model)
  assert.equal(request.store, false)
  assert.deepEqual(request.input[0].content[0], {
    type: 'text', text, annotations: [{type: 'speech_metadata', style: defaultSettings.voiceInstruction}],
  })
  assert.deepEqual(request.response_format, {type: 'audio', mime_type: 'audio/wav', sample_rate: 24_000})
  assert.deepEqual(request.generation_config.speech_config, [{voice: defaultSettings.voice}])
})

test('Gemini errors report invalid keys and retry a temporary network failure a bounded number of times', async context => {
  let online = true
  let requests = 0
  context.mock.method(globalThis, 'fetch', async () => {
    requests++
    if (!online) throw new TypeError('fetch failed')
    return Response.json({error: {code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. API_KEY_INVALID'}}, {status: 400})
  })

  const model = 'gemini-2.test-tts'
  const synthesizeWithKey = () => synthesize(defaultSettings, 'しぜん。', model, 'test-only-placeholder')
  await assert.rejects(synthesizeWithKey(), {status: 401, code: 'INVALID_API_KEY'})
  assert.equal(requests, 1)

  online = false
  await assert.rejects(synthesizeWithKey(), {status: 503, code: 'NETWORK_ERROR'})
  assert.equal(requests, 4)
})
