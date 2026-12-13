import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {access, lstat, realpath} from 'node:fs/promises'
import {basename, dirname, resolve} from 'node:path'
import express from 'express'
import type {ErrorRequestHandler, Response} from 'express'
import {z} from 'zod'
import {analysisSchema, hiraganaSchema, kanjiEntrySchema, templateSchema} from '../shared/contracts.ts'
import {checkKey, getModels, probeKeyHealth, testConnection} from './ai/gemini.ts'
import {audioPath, deleteAudio, generateAudio, listAudio, toWave} from './audio.ts'
import {ApiError, dataDirectory, readJson, rootDirectory, writeAtomic, writeJson} from './core.ts'
import {ensureDesktopExecutable} from './desktop-exe.ts'
import {importKanji, listKanji, saveKanji, deleteKanji} from './kanji/library.ts'
import {loadStrokes} from './kanji/strokes.ts'
import {analyzePrompt, prepareVideo, validateAnalysis} from './pipeline.ts'
import {RenderQueue} from './render/render-queue.ts'
import {
  activateHistoryKey,
  deleteHistoryKey,
  getAllHistoryKeySecrets,
  getHistoryKeySecret,
  getSettings,
  listKeyHistory,
  recordHistoryKeyCheck,
  removeKey,
  resolveOutputDirectory,
  revealHistoryKey,
  saveSettings,
  settingsPatchSchema,
} from './settings.ts'
import type {Template} from '../shared/contracts.ts'

const allowedOrigins = new Set(['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:3001', 'http://localhost:3001'])
const production = process.argv.includes('--production')
const app = express()
app.disable('x-powered-by')
app.use('/api', (request, response, next) => {
  response.set('X-Content-Type-Options', 'nosniff')
  const host = request.get('host')?.toLowerCase() ?? ''
  const referrer = request.get('origin')
  if (!/^(localhost|127\.0\.0\.1)(?::(?:5173|3001))?$/.test(host)
    || (!['GET', 'HEAD'].includes(request.method) && referrer && !allowedOrigins.has(referrer))
    || (!['GET', 'HEAD'].includes(request.method) && request.get('sec-fetch-site') === 'cross-site')) {
    return next(new ApiError(403, 'LOCAL_ONLY', 'API chỉ nhận yêu cầu từ Kanji AI Studio trên máy local.'))
  }
  next()
})
app.use('/api', express.json({limit: '36mb'}))

const queue = new RenderQueue({
  rootDirectory, production, prepare: prepareVideo,
  settings: async () => {
    const {outputDirectory, renderConcurrency} = await getSettings()
    return {outputDirectory: resolveOutputDirectory(outputDirectory), renderConcurrency}
  },
})
const templateFile = resolve(dataDirectory, 'templates.json')
const assetDirectory = resolve(dataDirectory, 'assets')
const assetName = /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|mp3|wav|ogg)$/
let templateWrite = Promise.resolve()

function updateTemplates(change: (templates: Template[]) => Template[]) {
  const work = templateWrite.then(async () => {
    const next = change(await readJson<Template[]>(templateFile, []))
    await writeJson(templateFile, next)
    return next
  })
  templateWrite = work.then(() => undefined, () => undefined)
  return work
}

async function sendMedia(response: Response, path: string) {
  await access(path).catch(() => { throw new ApiError(404, 'FILE_NOT_FOUND', 'Không tìm thấy tệp media.') })
  response.set('Access-Control-Allow-Origin', '*').sendFile(path)
}

app.get('/api/health', (_request, response) => response.json({status: 'ok', app: 'Kanji AI Studio'}))
app.get('/api/desktop/exe', async (_request, response) => {
  const exePath = await ensureDesktopExecutable()
  response.download(exePath, 'KanjiAIStudio.exe')
})
app.get('/api/settings', async (_request, response) => response.json(await getSettings()))
app.post('/api/settings', async (request, response) => response.json(await saveSettings(settingsPatchSchema.parse(request.body))))
app.delete('/api/gemini/key', async (_request, response) => response.json(await removeKey()))
const keyIdSchema = z.string().trim().min(1).max(100)
app.get('/api/gemini/keys', async (_request, response) => response.json(await listKeyHistory()))
app.post('/api/gemini/keys/check-all', async (_request, response) => {
  const [settings, secrets] = await Promise.all([getSettings(), getAllHistoryKeySecrets()])
  for (const item of secrets) {
    const result = await probeKeyHealth(item.key, settings)
    await recordHistoryKeyCheck(item.id, result)
  }
  response.set('Cache-Control', 'no-store').json(await listKeyHistory())
})
app.post('/api/gemini/keys/:id/reveal', async (request, response) => {
  const id = keyIdSchema.parse(request.params.id)
  response.set('Cache-Control', 'no-store').json(await revealHistoryKey(id))
})
app.post('/api/gemini/keys/:id/check', async (request, response) => {
  const id = keyIdSchema.parse(request.params.id)
  const [settings, secret] = await Promise.all([getSettings(), getHistoryKeySecret(id)])
  const result = await probeKeyHealth(secret, settings)
  const updated = await recordHistoryKeyCheck(id, result)
  if (!updated) throw new ApiError(404, 'KEY_NOT_FOUND', 'Không tìm thấy API Key trong lịch sử.')
  response.set('Cache-Control', 'no-store').json(updated)
})
app.post('/api/gemini/keys/:id/use', async (request, response) => {
  const id = keyIdSchema.parse(request.params.id)
  response.json(await activateHistoryKey(id))
})
app.delete('/api/gemini/keys/:id', async (request, response) => {
  const id = keyIdSchema.parse(request.params.id)
  response.json(await deleteHistoryKey(id))
})
app.post('/api/gemini/check-key', async (request, response) => {
  const {apiKey} = settingsPatchSchema.pick({apiKey: true}).parse(request.body ?? {})
  response.set('Cache-Control', 'no-store').json(await checkKey(apiKey))
})
app.get('/api/gemini/models', async (_request, response) => response.json(await getModels(undefined, 3, true)))
app.post('/api/gemini/models', async (request, response) => response.json(await getModels(settingsPatchSchema.parse(request.body).apiKey)))
app.post('/api/gemini/test', async (request, response) => {
  const {apiKey, ...draft} = settingsPatchSchema.parse(request.body ?? {})
  const {bytes, mime, textModel, ttsModel} = await testConnection({...await getSettings(), ...draft}, apiKey)
  try {
    toWave(bytes, mime)
  } catch (error) {
    if (error instanceof ApiError) throw new ApiError(error.status, error.code, 'Text đã phản hồi. Kiểm tra audio TTS — ' + error.message)
    throw error
  }
  response.json({ok: true, text: true, tts: true, textModel, ttsModel})
})

app.get('/api/kanji', async (_request, response) => response.json(await listKanji()))
app.post('/api/kanji', async (request, response) => {
  const entry = kanjiEntrySchema.omit({id: true, characters: true}).extend({id: kanjiEntrySchema.shape.id.optional()}).parse(request.body)
  response.json(await saveKanji(entry))
})
app.delete('/api/kanji/:id', async (request, response) => {
  await deleteKanji(kanjiEntrySchema.shape.id.parse(request.params.id))
  response.json({ok: true})
})
app.get('/api/kanji/strokes', async (request, response) => {
  const word = kanjiEntrySchema.shape.kanji.parse(request.query.word)
  response.json(await loadStrokes(word))
})
app.post('/api/kanji/import', async (request, response) => {
  const {format, content} = z.object({
    format: z.enum(['json', 'csv', 'txt']), content: z.string().trim().min(1).max(2_000_000),
  }).parse(request.body)
  response.json(await importKanji(format, content))
})

const audioRequest = z.object({
  kind: z.enum(['question', 'answer']), text: z.string().trim().min(1).max(200).optional(),
  regenerate: z.boolean().optional(), settings: settingsPatchSchema.optional(),
})
app.get('/api/audio/library', async (_request, response) => response.json(await listAudio()))
app.post('/api/audio/generate', async (request, response) => {
  const {kind, text, regenerate, settings: patch} = audioRequest.parse(request.body)
  const {apiKey, ...draft} = patch ?? {}
  const settings = {...await getSettings(), ...draft}
  response.json(await generateAudio(kind, kind === 'answer' ? hiraganaSchema.parse(text) : (text ?? settings.questionText), settings, regenerate, apiKey))
})
app.post('/api/audio/batch', async (request, response) => {
  const {kind, texts} = audioRequest.pick({kind: true}).extend({texts: z.array(z.string().trim().min(1).max(200)).min(1).max(100)}).parse(request.body)
  const settings = await getSettings()
  const results = []
  for (const text of new Set(kind === 'answer' ? z.array(hiraganaSchema).parse(texts) : texts)) {
    results.push(await generateAudio(kind, text, settings))
  }
  response.json(results)
})
app.delete('/api/audio/library/:id', async (request, response) => {
  await deleteAudio(request.params.id)
  response.json({ok: true})
})
app.get('/api/audio/file/:kind/:id', async (request, response) => {
  const kind = audioRequest.shape.kind.parse(request.params.kind)
  await sendMedia(response, audioPath(kind, request.params.id))
})

app.get('/api/templates', async (_request, response) => response.json(await readJson<Template[]>(templateFile, [])))
app.post('/api/templates', async (request, response) => {
  const template = templateSchema.parse(request.body)
  response.json(await updateTemplates((templates) => [...templates.filter((item) => item.id !== template.id), template]))
})
app.delete('/api/templates/:id', async (request, response) => {
  response.json(await updateTemplates((templates) => templates.filter((item) => item.id !== request.params.id)))
})
app.post('/api/assets', async (request, response) => {
  const {name, content} = z.object({
    name: z.string().max(200), content: z.string().max(35_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }).parse(request.body)
  const bytes = Buffer.from(content, 'base64')
  const file = createHash('sha256').update(bytes).digest('hex') + '.' + name.split('.').at(-1)?.toLowerCase()
  if (!assetName.test(file) || !bytes.length || bytes.length > 25_000_000) {
    throw new ApiError(400, 'INVALID_ASSET', 'Chọn tệp PNG, JPEG, WebP, MP3, WAV hoặc OGG dưới 25 MB.')
  }
  await writeAtomic(resolve(assetDirectory, file), bytes)
  response.status(201).json({url: '/api/assets/' + file})
})
app.get('/api/assets/:name', async (request, response) => {
  if (!assetName.test(request.params.name)) throw new ApiError(404, 'FILE_NOT_FOUND', 'Không tìm thấy tệp media.')
  await sendMedia(response, resolve(assetDirectory, request.params.name))
})

app.post('/api/prompt/analyze', async (request, response) => {
  const {prompt} = z.object({prompt: z.string().trim().min(1).max(12000)}).parse(request.body)
  response.json(await analyzePrompt(prompt))
})
app.post('/api/video/prepare', async (request, response) => {
  const analysis = analysisSchema.parse(request.body)
  validateAnalysis(analysis)
  const settings = await getSettings()
  const videos = []
  for (let index = 0; index < analysis.config.videoCount; index++) {
    videos.push(await prepareVideo(analysis, index, undefined, undefined, settings))
  }
  response.json(videos)
})
app.post('/api/video/render', async (request, response) => {
  const analysis = analysisSchema.parse(request.body)
  validateAnalysis(analysis)
  response.status(202).json(await queue.enqueue(analysis))
})

function jobById(id: string) {
  const job = queue.get(id)
  if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', 'Không tìm thấy render job.')
  return job
}

async function completedOutputFile(filePath: string, missingMessage: string) {
  resolveOutputDirectory(dirname(filePath))
  const info = await lstat(filePath).catch(() => null)
  if (!info?.isFile() || !info.size) throw new ApiError(404, 'FILE_NOT_FOUND', missingMessage)
  const actual = await realpath(filePath)
  resolveOutputDirectory(dirname(actual))
  return actual
}

async function completedFile(id: string) {
  const job = jobById(id)
  if (job.status !== 'completed' || !job.outputPath) throw new ApiError(409, 'RENDER_INCOMPLETE', 'Video chưa xuất xong.')
  return completedOutputFile(job.outputPath, 'Không tìm thấy tệp MP4.')
}

async function completedBatchZip(batchId: string) {
  const jobs = queue.batch(batchId)
  if (!jobs.length) throw new ApiError(404, 'BATCH_NOT_FOUND', 'Không tìm thấy gói xuất video.')
  const archive = jobs.find(job => job.archivePath)?.archivePath
  if (!archive || jobs.some(job => job.status !== 'completed')) {
    throw new ApiError(409, 'RENDER_INCOMPLETE', 'Các video trong gói chưa xuất xong.')
  }
  return completedOutputFile(archive, 'Không tìm thấy tệp ZIP tổng.')
}

app.get('/api/render/jobs', (_request, response) => response.json(queue.list()))
app.get('/api/render/jobs/:id', (request, response) => response.json(jobById(request.params.id)))
app.post('/api/render/jobs/:id/cancel', async (request, response) => {
  jobById(request.params.id)
  response.json(await queue.cancel(request.params.id))
})
app.post('/api/render/jobs/:id/retry', async (request, response) => {
  jobById(request.params.id)
  response.json(await queue.retry(request.params.id))
})
app.get('/api/render/jobs/:id/video', async (request, response) => {
  const path = await completedFile(request.params.id)
  if (request.query.download === '1') response.attachment(basename(path))
  await sendMedia(response, path)
})
app.get('/api/render/batches/:batchId/zip', async (request, response) => {
  const path = await completedBatchZip(request.params.batchId)
  if (request.query.download === '1') response.attachment(basename(path))
  await sendMedia(response, path)
})
app.post('/api/render/jobs/:id/open', async (request, response) => {
  const path = await completedFile(request.params.id)
  if (process.platform !== 'win32') throw new ApiError(400, 'WINDOWS_ONLY', 'Mở thư mục yêu cầu Windows Explorer.')
  const explorer = spawn(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [dirname(path)],
    {detached: true, stdio: 'ignore'})
  await new Promise<void>((opened, reject) => {
    explorer.once('spawn', opened)
    explorer.once('error', reject)
  })
  explorer.unref()
  response.json({ok: true})
})

app.use('/api', (_request, _response, next) => next(new ApiError(404, 'API_NOT_FOUND', 'Không tìm thấy endpoint.')))
if (production) {
  const dist = resolve(rootDirectory, 'dist')
  await access(resolve(dist, 'index.html'))
  app.use(express.static(dist))
  app.get('/{*splat}', (_request, response) => response.sendFile(resolve(dist, 'index.html')))
}
const errors: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error)
  if (error instanceof z.ZodError) {
    if (error.issues.some((issue) => issue.path.at(-1) === 'apiKey')) {
      response.status(400).json({error: {code: 'INVALID_KEY_FORMAT', message: 'Định dạng key chưa đúng. Mở API Keys trong Google AI Studio, chọn Copy API key rồi dán vào ô Gemini API Key.'}})
      return
    }
    response.status(400).json({error: {code: 'INVALID_INPUT', message: 'Dữ liệu không hợp lệ: ' + error.issues.map((issue) => issue.path.join('.') || 'body').join(', ')}})
    return
  }
  if (error instanceof ApiError) {
    response.status(error.status).json({error: {code: error.code, message: error.message}})
    return
  }
  const status = [400, 404, 413].includes(error?.status) ? error.status as number : 500
  response.status(status).json({error: {code: 'REQUEST_FAILED', message: 'Không thể xử lý yêu cầu. Kiểm tra định dạng dữ liệu và các tệp local.'}})
}
app.use(errors)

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
