import {createApp} from './app.ts'
import {rootDirectory} from './core.ts'
import {prepareVideo} from './pipeline.ts'
import {RenderQueue} from './render/render-queue.ts'
import {getSettings, resolveOutputDirectory} from './settings.ts'

const production = process.argv.includes('--production')

const queue = new RenderQueue({
  rootDirectory,
  production,
  prepare: prepareVideo,
  settings: async () => {
    const {outputDirectory, renderConcurrency} = await getSettings()
    return {outputDirectory: resolveOutputDirectory(outputDirectory), renderConcurrency}
  },
})

const app = await createApp({queue, production, rootDir: rootDirectory})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled background rejection:', reason)
})

app.listen(3001, '127.0.0.1', async () => {
  console.log('Kanji AI Studio API · http://127.0.0.1:3001')
  try {
    await queue.init()
  } catch {
    console.error('Không thể khởi tạo hàng đợi. Kiểm tra quyền truy cập thư mục data/jobs.')
  }
})
