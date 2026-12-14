import {Router} from 'express'
import {ensureDesktopExecutable} from '../desktop-exe.ts'

export function createSystemRouter() {
  const router = Router()

  router.get('/health', (_request, response) => response.json({status: 'ok', app: 'Kanji AI Studio'}))

  router.get('/desktop/exe', async (_request, response) => {
    const exePath = await ensureDesktopExecutable()
    response.download(exePath, 'KanjiAIStudio.exe')
  })

  return router
}
