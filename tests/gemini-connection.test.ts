import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {TestContext} from 'node:test'
import {checkKey, probeKeyHealth, testConnection} from '../server/ai/gemini.ts'
import {defaultSettings} from '../server/settings.ts'

const fakeKey = 'test-only-placeholder'
const textModel = 'gemini-4-hydrogen'
const modernTts = 'gemini-3.8-flash-tts'
const liteTts = 'gemini-3.8-flash-lite-tts'
const legacyTts = 'gemini-3.1-flash-tts-preview'
const pcm = Buffer.alloc(2_400, 0x21)
const pcmMime = 'audio/L16;rate=24000;codec=pcm'

test('checking a key requests one catalog page and generates no content', async (context) => {
  const requests: Request[] = []
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init))
    return Response.json({models: [{name: 'models/gemini-test'}], nextPageToken: 'unused-page'})
  })
  assert.deepEqual(await checkKey(fakeKey), {ok: true})
  assert.equal(requests.length, 1)
  const url = new URL(requests[0].url)
  assert.equal(requests[0].method, 'GET')
  assert.equal(url.origin + url.pathname, 'https://generativelanguage.googleapis.com/v1beta/models')
  assert.equal(url.searchParams.get('pageSize'), '1')
  assert.equal(requests[0].headers.get('x-goog-api-key'), fakeKey)
})

function interactionOutput(content: object) {
  return Response.json({id: 'test-interaction', status: 'completed', steps: [{type: 'model_output', content: [content]}]})
}

function interceptGemini(context: TestContext, responseFor: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = []
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request.clone())
    assert.equal(request.headers.get('x-goog-api-key'), fakeKey)
    return responseFor(request)
  })
  return requests
}

test('automatic Gemini connection discovers once and tests newest general text and full Japanese TTS', async context => {
  const models = [
    'gemini-3.5-flash-lite', textModel, 'gemini-3.1-pro-preview', 'gemini-transcribe-1', 'gemini-nano-banana-3',
    'gemini-omni-1.2-flash', liteTts, modernTts, legacyTts, 'gemini-2.5-pro-preview-tts',
  ]
  const requests = interceptGemini(context, async request => {
    if (request.method === 'GET') {
      assert.equal(new URL(request.url).pathname, '/v1beta/models')
      return Response.json({models: models.map(name => ({name: `models/${name}`, supportedGenerationMethods: ['generateContent']}))})
    }
    assert.equal(new URL(request.url).pathname, '/v1beta/interactions')
    const body = await request.json()
    if (body.response_format?.type === 'text') return interactionOutput({type: 'text', text: '{"ok":true}'})
    return interactionOutput({type: 'audio', mime_type: pcmMime, data: pcm.toString('base64')})
  })

  const result = await testConnection(defaultSettings, fakeKey)
  assert.equal(result.textModel, textModel)
  assert.equal(result.ttsModel, modernTts)
  assert.deepEqual(result.bytes, pcm)
  assert.equal(result.mime, pcmMime)
  assert.equal(requests.length, 3)
  assert.equal(requests.filter(request => request.method === 'GET').length, 1)
  const [textRequest, audioRequest] = await Promise.all(requests.slice(1).map(request => request.json()))
  assert.equal(textRequest.model, result.textModel)
  assert.equal(textRequest.store, false)
  assert.equal(textRequest.response_format.mime_type, 'application/json')
  assert.equal(textRequest.response_format.schema.properties.ok.type, 'boolean')
  assert.equal(audioRequest.model, modernTts)
  assert.equal(audioRequest.input[0].content[0].text, 'こんにちは。')
  assert.equal(audioRequest.response_format.type, 'audio')
})

test('an explicit 3.1 Flash TTS preview uses generateContent and the legacy voice field', async context => {
  const requests = interceptGemini(context, request => {
    const path = new URL(request.url).pathname
    if (path === '/v1beta/interactions') return interactionOutput({type: 'text', text: '{"ok":true}'})
    assert.equal(path, `/v1beta/models/${legacyTts}:generateContent`)
    return Response.json({candidates: [{content: {role: 'model', parts: [{inlineData: {
      mimeType: pcmMime, data: pcm.toString('base64'),
    }}]}}]})
  })

  const result = await testConnection({...defaultSettings, textModel, ttsModel: legacyTts}, fakeKey)
  assert.equal(result.textModel, textModel)
  assert.equal(result.ttsModel, legacyTts)
  assert.deepEqual(result.bytes, pcm)
  assert.equal(result.mime, pcmMime)
  assert.equal(requests.length, 2)
  const audioRequest = await requests[1].json()
  assert.deepEqual(audioRequest.generationConfig.responseModalities, ['AUDIO'])
  assert.equal(audioRequest.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, defaultSettings.voice)
  assert.match(audioRequest.contents[0].parts[0].text, /こんにちは。/u)
})

test('failed Text verification identifies the model and keeps the key out of the error', async context => {
  const requests = interceptGemini(context, () => Response.json({error: {
    code: 400, status: 'INVALID_ARGUMENT', message: `API key not valid. API_KEY_INVALID. Credential: ${fakeKey}`,
  }}, {status: 400}))

  await assert.rejects(testConnection({...defaultSettings, textModel, ttsModel: modernTts}, fakeKey), error => {
    assert.ok(error instanceof Error)
    assert.deepEqual({status: Reflect.get(error, 'status'), code: Reflect.get(error, 'code')}, {
      status: 401, code: 'INVALID_API_KEY',
    })
    assert.match(error.message, /Thử Text/u)
    assert.ok(error.message.includes(textModel))
    assert.ok(!error.message.includes(fakeKey))
    return true
  })
  assert.equal(requests.length, 1)
})

test('failed TTS verification reports successful Text and the selected TTS model', async context => {
  const requests = interceptGemini(context, async request => {
    const body = await request.json()
    if (body.model === textModel) return interactionOutput({type: 'text', text: '{"ok":true}'})
    return Response.json({error: {
      code: 400, status: 'INVALID_ARGUMENT', message: `Unsupported voice configuration. Internal request credential: ${fakeKey}`,
    }}, {status: 400})
  })

  await assert.rejects(testConnection({...defaultSettings, textModel, ttsModel: modernTts}, fakeKey), error => {
    assert.ok(error instanceof Error)
    assert.deepEqual({status: Reflect.get(error, 'status'), code: Reflect.get(error, 'code')}, {
      status: 400, code: 'GEMINI_BAD_REQUEST',
    })
    assert.match(error.message, /Text đã phản hồi/u)
    assert.match(error.message, /TTS/u)
    assert.ok(error.message.includes(modernTts))
    assert.ok(!error.message.includes(fakeKey))
    return true
  })
  assert.equal(requests.length, 2)
})

test('automatic text selection falls back to the next newest model on quota or transient unavailability', async context => {
  const requests = interceptGemini(context, async request => {
    if (request.method === 'GET') {
      return Response.json({models: [
        {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent']},
      ]})
    }
    const body = await request.json()
    if (body.model === 'gemini-4-hydrogen') {
      return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
    }
    if (body.response_format?.type === 'text') return interactionOutput({type: 'text', text: '{"ok":true}'})
    return interactionOutput({type: 'audio', mime_type: pcmMime, data: pcm.toString('base64')})
  })
  const result = await testConnection(defaultSettings, fakeKey)
  assert.equal(result.textModel, 'gemini-3.8-flash')
  assert.equal(result.ttsModel, 'gemini-3.8-flash-tts')
  assert.equal(requests.length, 4)
})

test('probeKeyHealth classifies alive, dead, quota-exhausted, and network-error keys accurately', async context => {
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.pathname === '/v1beta/models') {
      return Response.json({models: [{name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']}]})
    }
    return interactionOutput({type: 'text', text: '{"ok":true}'})
  })
  const alive = await probeKeyHealth(fakeKey, defaultSettings)
  assert.equal(alive.status, 'alive')
  assert.equal(alive.testedModel, 'gemini-4-hydrogen')

  context.mock.restoreAll()
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    error: {code: 400, status: 'INVALID_ARGUMENT', message: 'API key expired. API_KEY_EXPIRED'},
  }, {status: 400}))
  const dead = await probeKeyHealth(fakeKey, defaultSettings)
  assert.equal(dead.status, 'dead')

  context.mock.restoreAll()
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.pathname === '/v1beta/models') {
      return Response.json({models: [{name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']}]})
    }
    return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
  })
  const exhausted = await probeKeyHealth(fakeKey, defaultSettings)
  assert.equal(exhausted.status, 'exhausted')

  context.mock.restoreAll()
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.pathname === '/v1beta/models') {
      return Response.json({models: [
        {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent']},
      ]})
    }
    return interactionOutput({type: 'text', text: '{"ok":true}'})
  })
  const fallbackHealth = await (async () => {
    context.mock.restoreAll()
    context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (new URL(request.url).pathname === '/v1beta/models') {
        return Response.json({models: [
          {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
          {name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent']},
        ]})
      }
      const body = await request.json()
      if (body.model === 'gemini-4-hydrogen') {
        return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
      }
      return interactionOutput({type: 'text', text: '{"ok":true}'})
    })
    return probeKeyHealth(fakeKey, defaultSettings)
  })()
  assert.equal(fallbackHealth.status, 'alive')
  assert.equal(fallbackHealth.testedModel, 'gemini-3.5-flash-lite')
  assert.match(fallbackHealth.statusMessage, /gemini-3\.5-flash-lite/u)
  assert.match(fallbackHealth.statusMessage, /gemini-4-hydrogen/u)
  assert.match(fallbackHealth.statusMessage, /TTS/u)

  context.mock.restoreAll()
  context.mock.method(globalThis, 'fetch', async () => {
    throw Object.assign(new Error('network error'), {code: 'ETIMEDOUT'})
  })
  const offline = await probeKeyHealth(fakeKey, defaultSettings)
  assert.equal(offline.status, 'error')
})

test('automatic TTS falls back across speech models on quota and includes failing TTS model names when exhausted', async context => {
  const requests = interceptGemini(context, async request => {
    if (request.method === 'GET') {
      return Response.json({models: [
        {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash-lite-tts', supportedGenerationMethods: ['generateContent']},
      ]})
    }
    const body = await request.json()
    if (body.model === 'gemini-3.8-flash-tts') {
      return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
    }
    if (body.response_format?.type === 'text') return interactionOutput({type: 'text', text: '{"ok":true}'})
    return interactionOutput({type: 'audio', mime_type: pcmMime, data: pcm.toString('base64')})
  })
  const result = await testConnection(defaultSettings, fakeKey)
  assert.equal(result.ttsModel, 'gemini-3.8-flash-lite-tts')
  assert.equal(requests.filter(request => request.method === 'POST').length, 3)

  context.mock.restoreAll()
  interceptGemini(context, async request => {
    if (request.method === 'GET') {
      return Response.json({models: [
        {name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent']},
        {name: 'models/gemini-3.8-flash-lite-tts', supportedGenerationMethods: ['generateContent']},
      ]})
    }
    const body = await request.json()
    if (body.response_format?.type === 'text') return interactionOutput({type: 'text', text: '{"ok":true}'})
    return Response.json({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded'}}, {status: 429})
  })
  await assert.rejects(testConnection(defaultSettings, fakeKey), error => {
    assert.ok(error instanceof Error)
    assert.equal(Reflect.get(error, 'code'), 'QUOTA_EXCEEDED')
    assert.match(error.message, /gemini-3\.8-flash-tts/u)
    assert.match(error.message, /gemini-3\.8-flash-lite-tts/u)
    return true
  })
})
