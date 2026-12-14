import {Router} from 'express'
import {getSettings, saveSettings, settingsPatchSchema} from '../settings.ts'

export function createSettingsRouter() {
  const router = Router()

  router.get('/settings', async (_request, response) => response.json(await getSettings()))

  router.post('/settings', async (request, response) => {
    response.json(await saveSettings(settingsPatchSchema.parse(request.body)))
  })

  return router
}
