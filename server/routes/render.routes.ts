import {basename} from 'node:path'
import {Router} from 'express'
import {z} from 'zod'
import {analysisSchema} from '../../shared/contracts.ts'
import {analyzePrompt, prepareVideo, validateAnalysis} from '../pipeline.ts'
import type {RenderQueue} from '../render/render-queue.ts'
import {
  getJobOrThrow,
  openFolderInExplorer,
  resolveCompletedBatchZip,
  resolveCompletedJobFile,
  sendMedia,
} from '../services/media.ts'
import {getSettings} from '../settings.ts'

const promptBodySchema = z.object({
  prompt: z.string().trim().min(1).max(12000),
})

export function createRenderRouter(queue: RenderQueue) {
  const router = Router()

  router.post('/prompt/analyze', async (request, response) => {
    const {prompt} = promptBodySchema.parse(request.body)
    response.json(await analyzePrompt(prompt))
  })

  router.post('/video/prepare', async (request, response) => {
    const analysis = analysisSchema.parse(request.body)
    validateAnalysis(analysis)
    const settings = await getSettings()
    const videos = []
    for (let index = 0; index < analysis.config.videoCount; index++) {
      videos.push(await prepareVideo(analysis, index, undefined, undefined, settings))
    }
    response.json(videos)
  })

  router.post('/video/render', async (request, response) => {
    const analysis = analysisSchema.parse(request.body)
    validateAnalysis(analysis)
    response.status(202).json(await queue.enqueue(analysis))
  })

  router.get('/render/jobs', (_request, response) => response.json(queue.list()))

  router.get('/render/jobs/:id', (request, response) => response.json(getJobOrThrow(queue, request.params.id)))

  router.post('/render/jobs/:id/cancel', async (request, response) => {
    getJobOrThrow(queue, request.params.id)
    response.json(await queue.cancel(request.params.id))
  })

  router.post('/render/jobs/:id/retry', async (request, response) => {
    getJobOrThrow(queue, request.params.id)
    response.json(await queue.retry(request.params.id))
  })

  router.get('/render/jobs/:id/video', async (request, response) => {
    const filePath = await resolveCompletedJobFile(queue, request.params.id)
    if (request.query.download === '1') response.attachment(basename(filePath))
    await sendMedia(response, filePath)
  })

  router.get('/render/batches/:batchId/zip', async (request, response) => {
    const filePath = await resolveCompletedBatchZip(queue, request.params.batchId)
    if (request.query.download === '1') response.attachment(basename(filePath))
    await sendMedia(response, filePath)
  })

  router.post('/render/jobs/:id/open', async (request, response) => {
    const filePath = await resolveCompletedJobFile(queue, request.params.id)
    await openFolderInExplorer(filePath)
    response.json({ok: true})
  })

  return router
}
