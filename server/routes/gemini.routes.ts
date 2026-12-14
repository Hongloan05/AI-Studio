import {Router} from 'express'
import {z} from 'zod'
import {checkKey, getModels, probeKeyHealth, testConnection} from '../ai/gemini.ts'
import {toWave} from '../audio.ts'
import {ApiError} from '../core.ts'
import {
  activateHistoryKey,
  deleteHistoryKey,
  getAllHistoryKeySecrets,
  getHistoryKeySecret,
  getSettings,
  listKeyHistory,
  recordHistoryKeyCheck,
  removeKey,
  revealHistoryKey,
  settingsPatchSchema,
} from '../settings.ts'

const keyIdSchema = z.string().trim().min(1).max(100)

export function createGeminiRouter() {
  const router = Router()

  router.delete('/gemini/key', async (_request, response) => response.json(await removeKey()))

  router.get('/gemini/keys', async (_request, response) => response.json(await listKeyHistory()))

  router.post('/gemini/keys/check-all', async (_request, response) => {
    const [settings, secrets] = await Promise.all([getSettings(), getAllHistoryKeySecrets()])
    for (const item of secrets) {
      const result = await probeKeyHealth(item.key, settings)
      await recordHistoryKeyCheck(item.id, result)
    }
    response.set('Cache-Control', 'no-store').json(await listKeyHistory())
  })

  router.post('/gemini/keys/:id/reveal', async (request, response) => {
    const id = keyIdSchema.parse(request.params.id)
    response.set('Cache-Control', 'no-store').json(await revealHistoryKey(id))
  })

  router.post('/gemini/keys/:id/check', async (request, response) => {
    const id = keyIdSchema.parse(request.params.id)
    const [settings, secret] = await Promise.all([getSettings(), getHistoryKeySecret(id)])
    const result = await probeKeyHealth(secret, settings)
    const updated = await recordHistoryKeyCheck(id, result)
    if (!updated) throw new ApiError(404, 'KEY_NOT_FOUND', 'Không tìm thấy API Key trong lịch sử.')
    response.set('Cache-Control', 'no-store').json(updated)
  })

  router.post('/gemini/keys/:id/use', async (request, response) => {
    const id = keyIdSchema.parse(request.params.id)
    response.json(await activateHistoryKey(id))
  })

  router.delete('/gemini/keys/:id', async (request, response) => {
    const id = keyIdSchema.parse(request.params.id)
    response.json(await deleteHistoryKey(id))
  })

  router.post('/gemini/check-key', async (request, response) => {
    const {apiKey} = settingsPatchSchema.pick({apiKey: true}).parse(request.body ?? {})
    response.set('Cache-Control', 'no-store').json(await checkKey(apiKey))
  })

  router.get('/gemini/models', async (_request, response) => response.json(await getModels(undefined, 3, true)))

  router.post('/gemini/models', async (request, response) => {
    response.json(await getModels(settingsPatchSchema.parse(request.body).apiKey))
  })

  router.post('/gemini/test', async (request, response) => {
    const {apiKey, ...draft} = settingsPatchSchema.parse(request.body ?? {})
    const {bytes, mime, textModel, ttsModel} = await testConnection({...await getSettings(), ...draft}, apiKey)
    try {
      toWave(bytes, mime)
    } catch (error) {
      if (error instanceof ApiError) {
        throw new ApiError(error.status, error.code, 'Text đã phản hồi. Kiểm tra audio TTS — ' + error.message)
      }
      throw error
    }
    response.json({ok: true, text: true, tts: true, textModel, ttsModel})
  })

  return router
}
