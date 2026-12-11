import {GoogleGenAI, Modality} from '@google/genai'
import {setTimeout as delay} from 'node:timers/promises'
import {z} from 'zod'
import type {Settings} from '../../shared/contracts.ts'
import {ApiError} from '../core.ts'
import {getKey} from '../settings.ts'
import {geminiError} from './gemini-error.ts'

async function withGemini<T>(operation: (client: GoogleGenAI) => Promise<T>, key?: string, signal?: AbortSignal, maxAttempts = 3) {
  const apiKey = key || await getKey()
  if (!apiKey) throw new ApiError(400, 'MISSING_API_KEY', 'Cần kết nối Gemini API Key trong Settings.')
  const client = new GoogleGenAI({apiKey, httpOptions: {apiVersion: 'v1beta', timeout: 30_000}})
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      return await operation(client)
    } catch (error) {
      signal?.throwIfAborted()
      const mapped = geminiError(error, apiKey)
      if (attempt + 1 >= maxAttempts || !['QUOTA_EXCEEDED', 'NETWORK_ERROR'].includes(mapped.code)) throw mapped
      await delay(600 * 2 ** attempt + Math.random() * 300, undefined, {signal})
    }
  }
}

function modelName(model: string) {
  return model.replace(/^models\//, '')
}

const isLegacyModel = (model: string) => /^gemini-2\./i.test(model)

type ModelCatalog = {text: string[]; tts: string[]}

// Prefer general-purpose text and single-speaker TTS from the account's catalog.
const preferredModels = {
  text: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'],
  tts: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
}

async function connectionStep<T>(label: string, operation: () => Promise<T>) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof ApiError) throw new ApiError(error.status, error.code, label + ' — ' + error.message)
    throw error
  }
}

function modelLabel(name: string, draftKey?: string) {
  return /^gemini-[a-z0-9.-]{1,85}$/i.test(name) && !(draftKey && name.includes(draftKey)) ? ' (' + name + ')' : ''
}

export async function checkKey(key?: string) {
  await connectionStep('Kiểm tra key', () => withGemini(async (client) => {
    await client.models.list({config: {pageSize: 1, httpOptions: {timeout: 15_000}}})
  }, key, undefined, 1))
  return {ok: true}
}

export async function getModels(key?: string) {
  return connectionStep('Tải danh sách model', () => withGemini(async (client) => {
    const text: string[] = []
    const tts: string[] = []
    for await (const model of await client.models.list({config: {pageSize: 100}})) {
      if (!model.name) continue
      const name = modelName(model.name)
      if (!/^gemini-/i.test(name)) continue
      if (/(?:tts|text-to-speech)/i.test(name)) tts.push(name)
      else if (model.supportedActions?.some((action) => ['generateContent', 'createInteraction', 'interact'].includes(action))
        && !/(image|embedding|live|audio|computer.?use|robotics|agent|decision|transcri|omni|nano-banana|deep-research)/i.test(name)) text.push(name)
    }
    return {text: text.sort(), tts: tts.sort()}
  }, key))
}

async function selectedModel(settings: Settings, mode: keyof ModelCatalog, key?: string, catalog?: ModelCatalog) {
  const configured = mode === 'text' ? settings.textModel : settings.ttsModel
  if (configured) return modelName(configured)
  const available = (catalog ?? await getModels(key))[mode]
  const model = preferredModels[mode].find((name) => available.includes(name))
    ?? available.find((name) => !/preview|experimental|-exp|latest/.test(name)) ?? available[0]
  if (!model) throw new ApiError(400, 'MODEL_UNAVAILABLE', 'Model unavailable. Chọn model Gemini phù hợp trong Settings.')
  return model
}

export const selectSpeechModel = (settings: Settings, key?: string) => selectedModel(settings, 'tts', key)

export async function generateStructured<T extends z.ZodType>(settings: Settings, schema: T, instruction: string, input: string, key?: string): Promise<z.infer<T>> {
  const model = await selectedModel(settings, 'text', key)
  const jsonSchema = z.toJSONSchema(schema, {
    io: 'input',
    override: ({jsonSchema}) => {
      delete jsonSchema.pattern
      delete jsonSchema.multipleOf
      delete jsonSchema.exclusiveMinimum
      delete jsonSchema.exclusiveMaximum
      delete jsonSchema.minimum
      delete jsonSchema.maximum
      delete jsonSchema.minLength
      delete jsonSchema.maxLength
      delete jsonSchema.minItems
      delete jsonSchema.maxItems
    },
  })
  delete jsonSchema.$schema
  const text = await withGemini(async (client) => {
    if (isLegacyModel(model)) {
      const result = await client.models.generateContent({
        model, contents: input,
        config: {systemInstruction: instruction, responseMimeType: 'application/json', responseJsonSchema: jsonSchema},
      })
      return result.text
    }
    const result = await client.interactions.create({
      model, input, system_instruction: instruction, store: false,
      response_format: {type: 'text', mime_type: 'application/json', schema: jsonSchema},
    }, {maxRetries: 0})
    return result.output_text
  }, key)
  try {
    return schema.parse(JSON.parse(text ?? ''))
  } catch {
    throw new ApiError(502, 'INVALID_GEMINI_RESPONSE', 'Gemini trả về dữ liệu không hợp lệ. Hãy thử lại hoặc diễn đạt prompt cụ thể hơn.')
  }
}

export async function synthesize(settings: Settings, text: string, model: string, key?: string, signal?: AbortSignal) {
  if (!isLegacyModel(model) && model !== 'gemini-3.1-flash-tts-preview') {
    const interaction = await withGemini((client) => client.interactions.create({
      model, store: false,
      input: [{
        type: 'user_input',
        content: [{type: 'text', text, annotations: [{type: 'speech_metadata', style: settings.voiceInstruction}]}],
      }],
      response_format: {type: 'audio', mime_type: 'audio/wav', sample_rate: 24000},
      generation_config: {speech_config: [{voice: settings.voice}]},
    }, {signal, maxRetries: 0}), key, signal)
    const audio = interaction.output_audio
    if (!audio?.data) throw new ApiError(502, 'TTS_FAILED', 'TTS generation failed. Gemini không trả về âm thanh.')
    return {bytes: Buffer.from(audio.data, 'base64'), mime: audio.mime_type ?? ''}
  }
  const response = await withGemini((client) => client.models.generateContent({
    model,
    contents: settings.voiceInstruction + '\nSpeak the Japanese text in the delimiters only.\n<text>\n' + text + '\n</text>',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: settings.voice}}},
      abortSignal: signal,
    },
  }), key, signal)
  const audio = response.candidates?.[0]?.content?.parts?.map((part) => part.inlineData).find((part) => part?.data)
  if (!audio?.data) throw new ApiError(502, 'TTS_FAILED', 'TTS generation failed. Gemini không trả về âm thanh.')
  return {bytes: Buffer.from(audio.data, 'base64'), mime: audio.mimeType ?? ''}
}

export async function testConnection(settings: Settings, key?: string) {
  // A single catalog snapshot suffices for both automatic selections.
  const catalog = !settings.textModel ? await getModels(key) : undefined
  const textModel = await connectionStep('Chọn model Text', () => selectedModel(settings, 'text', key, catalog))
  await connectionStep('Thử Text' + modelLabel(textModel, key), () =>
    generateStructured({...settings, textModel}, z.object({ok: z.boolean()}),
      'Return a JSON object with ok set to true.', 'Connection test.', key))
  const ttsModel = await connectionStep('Text đã phản hồi. Chọn model TTS', () =>
    selectedModel(settings, 'tts', key, catalog))
  const audio = await connectionStep('Text đã phản hồi. Thử TTS' + modelLabel(ttsModel, key), () =>
    synthesize(settings, 'こんにちは。', ttsModel, key))
  return {...audio, textModel, ttsModel}
}
