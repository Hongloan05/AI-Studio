import {GoogleGenAI, Modality} from '@google/genai'
import {setTimeout as delay} from 'node:timers/promises'
import {z} from 'zod'
import type {KeyHealthStatus, Settings} from '../../shared/contracts.ts'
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

// Prefer newest general-purpose text and single-speaker TTS from the account's catalog.
const preferredModels = {
  text: [
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-4-argon',
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
  ],
  tts: [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
    'gemini-3.1-flash-tts-preview',
    'gemini-2.5-pro-preview-tts',
    'gemini-2.5-flash-preview-tts',
  ],
}

function modelVersionScore(name: string) {
  const match = /^gemini-(\d+)(?:\.(\d+))?/i.exec(name)
  if (!match) return 0
  return Number(match[1]) * 100 + Number(match[2] ?? 0)
}

function rankModels(available: readonly string[], mode: keyof ModelCatalog) {
  const preferred = preferredModels[mode]
  const preferredSet = new Set(preferred)
  const orderedPreferred = preferred.filter((name) => available.includes(name))
  const remaining = available
    .filter((name) => !preferredSet.has(name))
    .sort((a, b) => {
      const aPreview = /preview|experimental|-exp|latest/.test(a) ? 1 : 0
      const bPreview = /preview|experimental|-exp|latest/.test(b) ? 1 : 0
      if (aPreview !== bPreview) return aPreview - bPreview
      return modelVersionScore(b) - modelVersionScore(a) || b.localeCompare(a)
    })
  return [...orderedPreferred, ...remaining]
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

export async function getModels(key?: string, maxAttempts = 3) {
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
    const sortedText = text.sort()
    const sortedTts = tts.sort()
    return {
      text: sortedText,
      tts: sortedTts,
      recommended: {
        text: rankModels(sortedText, 'text')[0] ?? '',
        tts: rankModels(sortedTts, 'tts')[0] ?? '',
      },
    }
  }, key, undefined, maxAttempts))
}

async function candidateModels(settings: Settings, mode: keyof ModelCatalog, key?: string, catalog?: ModelCatalog) {
  const configured = mode === 'text' ? settings.textModel : settings.ttsModel
  if (configured) return [modelName(configured)]
  const available = (catalog ?? await getModels(key))[mode]
  const ranked = rankModels(available, mode)
  if (!ranked.length) throw new ApiError(400, 'MODEL_UNAVAILABLE', 'Model unavailable. Chọn model Gemini phù hợp trong Settings.')
  return ranked
}

async function selectedModel(settings: Settings, mode: keyof ModelCatalog, key?: string, catalog?: ModelCatalog) {
  return (await candidateModels(settings, mode, key, catalog))[0]
}

export const selectSpeechModel = (settings: Settings, key?: string) => selectedModel(settings, 'tts', key)

const fallbackCodes = new Set(['QUOTA_EXCEEDED', 'NETWORK_ERROR', 'MODEL_UNAVAILABLE', 'GEMINI_FAILED'])

async function generateStructuredWithModel<T extends z.ZodType>(
  settings: Settings, schema: T, instruction: string, input: string, key?: string, catalog?: ModelCatalog, maxAttempts?: number,
): Promise<{data: z.infer<T>; model: string}> {
  const candidates = await candidateModels(settings, 'text', key, catalog)
  const automatic = !settings.textModel && candidates.length > 1
  const attemptsPerModel = maxAttempts ?? (automatic ? 1 : 3)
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

  let text: string | undefined
  let usedModel = candidates[0]
  let lastError: unknown
  for (const [index, model] of candidates.entries()) {
    usedModel = model
    try {
      text = await withGemini(async (client) => {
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
      }, key, undefined, index + 1 < candidates.length && automatic ? 1 : attemptsPerModel)
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      if (!automatic || !(error instanceof ApiError) || !fallbackCodes.has(error.code) || index + 1 >= candidates.length) {
        throw error
      }
    }
  }
  if (lastError) throw lastError

  try {
    return {data: schema.parse(JSON.parse(text ?? '')), model: usedModel}
  } catch {
    throw new ApiError(502, 'INVALID_GEMINI_RESPONSE', 'Gemini trả về dữ liệu không hợp lệ. Hãy thử lại hoặc diễn đạt prompt cụ thể hơn.')
  }
}

export async function generateStructured<T extends z.ZodType>(settings: Settings, schema: T, instruction: string, input: string, key?: string, catalog?: ModelCatalog): Promise<z.infer<T>> {
  return (await generateStructuredWithModel(settings, schema, instruction, input, key, catalog)).data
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
  const catalog = (!settings.textModel || !settings.ttsModel) ? await getModels(key) : undefined
  const initialTextModel = await connectionStep('Chọn model Text', () => selectedModel(settings, 'text', key, catalog))
  const textResult = await connectionStep('Thử Text' + modelLabel(initialTextModel, key), () =>
    generateStructuredWithModel(settings, z.object({ok: z.boolean()}),
      'Return a JSON object with ok set to true.', 'Connection test.', key, catalog))
  const textModel = textResult.model
  const ttsModel = await connectionStep('Text đã phản hồi. Chọn model TTS', () =>
    selectedModel(settings, 'tts', key, catalog))
  const audio = await connectionStep('Text đã phản hồi. Thử TTS' + modelLabel(ttsModel, key), () =>
    synthesize(settings, 'こんにちは。', ttsModel, key))
  return {...audio, textModel, ttsModel}
}

const deadKeyErrorCodes = new Set([
  'INVALID_API_KEY', 'GEMINI_KEY_RESTRICTED', 'GEMINI_FREE_TIER_UNAVAILABLE',
  'GEMINI_REGION_UNAVAILABLE', 'GEMINI_PROJECT_RESTRICTED', 'GEMINI_BILLING_REQUIRED',
  'GEMINI_ACCESS_DENIED', 'MODEL_UNAVAILABLE',
])

export async function probeKeyHealth(key: string, settings: Settings): Promise<{
  status: KeyHealthStatus
  statusMessage: string
  testedModel?: string
}> {
  try {
    const probeSettings = {...settings, textModel: ''}
    const catalog = await getModels(key, 1)
    const textResult = await generateStructuredWithModel(
      probeSettings,
      z.object({ok: z.boolean()}),
      'Return a JSON object with ok set to true.',
      'Key health check.',
      key,
      catalog,
      1,
    )
    return {
      status: 'alive',
      statusMessage: `Còn dùng được · phản hồi qua ${textResult.model}`,
      testedModel: textResult.model,
    }
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 'QUOTA_EXCEEDED') {
        return {status: 'exhausted', statusMessage: 'Hết quota / vượt giới hạn sử dụng (HTTP 429).'}
      }
      if (error.code === 'NETWORK_ERROR') {
        return {status: 'error', statusMessage: error.message}
      }
      if (deadKeyErrorCodes.has(error.code)) {
        return {status: 'dead', statusMessage: error.message}
      }
      return {status: 'dead', statusMessage: error.message}
    }
    return {status: 'error', statusMessage: 'Không thể kiểm tra khóa lúc này.'}
  }
}
