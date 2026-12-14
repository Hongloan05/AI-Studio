import {access} from 'node:fs/promises'
import {resolve} from 'node:path'
import express from 'express'
import {rootDirectory} from './core.ts'
import {apiNotFoundHandler, errorHandler} from './middleware/error-handler.ts'
import {localOnlyMiddleware} from './middleware/local-guard.ts'
import type {RenderQueue} from './render/render-queue.ts'
import {createAudioRouter} from './routes/audio.routes.ts'
import {createGeminiRouter} from './routes/gemini.routes.ts'
import {createKanjiRouter} from './routes/kanji.routes.ts'
import {createRenderRouter} from './routes/render.routes.ts'
import {createSettingsRouter} from './routes/settings.routes.ts'
import {createSystemRouter} from './routes/system.routes.ts'
import {createTemplatesRouter} from './routes/templates.routes.ts'

export interface CreateAppOptions {
  queue: RenderQueue
  production?: boolean
  rootDir?: string
}

export async function createApp({queue, production = false, rootDir = rootDirectory}: CreateAppOptions) {
  const app = express()
  app.disable('x-powered-by')

  app.use('/api', localOnlyMiddleware)
  app.use('/api', express.json({limit: '36mb'}))

  app.use('/api', createSystemRouter())
  app.use('/api', createSettingsRouter())
  app.use('/api', createGeminiRouter())
  app.use('/api', createKanjiRouter())
  app.use('/api', createAudioRouter())
  app.use('/api', createTemplatesRouter())
  app.use('/api', createRenderRouter(queue))
  app.use('/api', apiNotFoundHandler)

  if (production) {
    const dist = resolve(rootDir, 'dist')
    await access(resolve(dist, 'index.html'))
    app.use(express.static(dist))
    app.get('/{*splat}', (_request, response) => response.sendFile(resolve(dist, 'index.html')))
  }

  app.use(errorHandler)
  return app
}
