import {Router} from 'express'
import {z} from 'zod'
import {hiraganaSchema} from '../../shared/contracts.ts'
import {audioPath, deleteAudio, generateAudio, listAudio} from '../audio.ts'
import {sendMedia} from '../services/media.ts'
import {getSettings, settingsPatchSchema} from '../settings.ts'

const audioRequestSchema = z.object({
  kind: z.enum(['question', 'answer']),
  text: z.string().trim().min(1).max(200).optional(),
  regenerate: z.boolean().optional(),
  settings: settingsPatchSchema.optional(),
})

const audioBatchSchema = audioRequestSchema.pick({kind: true}).extend({
  texts: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
})

export function createAudioRouter() {
  const router = Router()

  router.get('/audio/library', async (_request, response) => response.json(await listAudio()))

  router.post('/audio/generate', async (request, response) => {
    const {kind, text, regenerate, settings: patch} = audioRequestSchema.parse(request.body)
    const {apiKey, ...draft} = patch ?? {}
    const settings = {...await getSettings(), ...draft}
    const targetText = kind === 'answer' ? hiraganaSchema.parse(text) : (text ?? settings.questionText)
    response.json(await generateAudio(kind, targetText, settings, regenerate, apiKey))
  })

  router.post('/audio/batch', async (request, response) => {
    const {kind, texts} = audioBatchSchema.parse(request.body)
    const settings = await getSettings()
    const results = []
    for (const text of new Set(kind === 'answer' ? z.array(hiraganaSchema).parse(texts) : texts)) {
      results.push(await generateAudio(kind, text, settings))
    }
    response.json(results)
  })

  router.delete('/audio/library/:id', async (request, response) => {
    await deleteAudio(request.params.id)
    response.json({ok: true})
  })

  router.get('/audio/file/:kind/:id', async (request, response) => {
    const kind = audioRequestSchema.shape.kind.parse(request.params.kind)
    await sendMedia(response, audioPath(kind, request.params.id))
  })

  return router
}
