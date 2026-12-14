import {Router} from 'express'
import {z} from 'zod'
import {templateSchema} from '../../shared/contracts.ts'
import {resolveAssetPath, saveUploadedAsset} from '../services/assets.ts'
import {sendMedia} from '../services/media.ts'
import {deleteTemplate, listTemplates, saveTemplate} from '../services/templates.ts'

const assetUploadSchema = z.object({
  name: z.string().max(200),
  content: z.string().max(35_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
})

export function createTemplatesRouter() {
  const router = Router()

  router.get('/templates', async (_request, response) => response.json(await listTemplates()))

  router.post('/templates', async (request, response) => {
    response.json(await saveTemplate(templateSchema.parse(request.body)))
  })

  router.delete('/templates/:id', async (request, response) => {
    response.json(await deleteTemplate(request.params.id))
  })

  router.post('/assets', async (request, response) => {
    const {name, content} = assetUploadSchema.parse(request.body)
    response.status(201).json(await saveUploadedAsset(name, content))
  })

  router.get('/assets/:name', async (request, response) => {
    await sendMedia(response, resolveAssetPath(request.params.name))
  })

  return router
}
