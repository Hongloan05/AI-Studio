import {createHash} from 'node:crypto'
import {readdir, readFile, rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import type {AudioEntry, Settings} from '../shared/contracts.ts'
import {selectSpeechModel, synthesize} from './ai/gemini.ts'
import {ApiError, dataDirectory, origin, readJson, writeAtomic, writeJson} from './core.ts'

export type AudioKind = AudioEntry['kind']
const audioDirectory = resolve(dataDirectory, 'audio')
const automaticModelFile = resolve(audioDirectory, 'automatic-model.json')
const folders = {question: 'common', answer: 'answers'} as const
const cacheId = /^[a-f0-9]{64}$/
const inFlight = new Map<string, Promise<AudioEntry>>()
const waiters: Array<() => void> = []
let active = 0

async function limit<T>(operation: () => Promise<T>) {
  if (active < 2) active++
  else await new Promise<void>((permit) => waiters.push(permit))
  try {
    return await operation()
  } finally {
    const next = waiters.shift()
    if (next) next()
    else active--
  }
}

function badAudio() {
  return new ApiError(502, 'TTS_FAILED', 'TTS generation failed. Dữ liệu âm thanh không đúng định dạng PCM/WAV.')
}

export function wavDuration(wav: Buffer) {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE'
    || wav.readUInt32LE(4) + 8 > wav.length) throw badAudio()
  let bytesPerSecond = 0
  let dataLength = 0
  for (let cursor = 12; cursor + 8 <= wav.length;) {
    const type = wav.toString('ascii', cursor, cursor + 4)
    const size = wav.readUInt32LE(cursor + 4)
    const content = cursor + 8
    if (content + size > wav.length) throw badAudio()
    if (type === 'fmt ' && size >= 16) bytesPerSecond = wav.readUInt32LE(content + 8)
    if (type === 'data') dataLength += size
    cursor = content + size + (size % 2)
  }
  if (!bytesPerSecond || !dataLength) throw badAudio()
  return dataLength / bytesPerSecond
}

export function toWave(bytes: Buffer, mime: string) {
  if (bytes.toString('ascii', 0, 4) === 'RIFF') {
    wavDuration(bytes)
    return bytes
  }
  if (!/^(audio\/(?:L16|pcm|x-pcm)|)(?:;|$)/i.test(mime)) throw badAudio()
  const metadata = new Map(mime.toLowerCase().split(';').slice(1).map((param) => param.trim().split('=') as [string, string]))
  const rate = Number(metadata.get('rate') ?? 24000)
  const channels = Number(metadata.get('channels') ?? 1)
  const bits = Number(metadata.get('bit-depth') ?? 16)
  const align = channels * bits / 8
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || ![1, 2].includes(channels)
    || bits !== 16 || !bytes.length || bytes.length % align) throw badAudio()
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + bytes.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * align, 28)
  header.writeUInt16LE(align, 32)
  header.writeUInt16LE(bits, 34)
  header.write('data', 36)
  header.writeUInt32LE(bytes.length, 40)
  return Buffer.concat([header, bytes])
}

export function audioPath(kind: AudioKind, id: string) {
  if (!cacheId.test(id)) throw new ApiError(404, 'AUDIO_NOT_FOUND', 'Không tìm thấy audio.')
  return resolve(audioDirectory, folders[kind], id + '.wav')
}

async function cachedAudio(kind: AudioKind, id: string): Promise<AudioEntry | null> {
  const path = audioPath(kind, id)
  try {
    const [meta, wav] = await Promise.all([readJson<AudioEntry | null>(path + '.json', null), readFile(path)])
    if (!meta?.text) return null
    return {id, kind, text: meta.text, duration: wavDuration(wav), url: origin + '/api/audio/file/' + kind + '/' + id}
  } catch {
    return null
  }
}

let cachedSpeechModel: {model: string; expiresAt: number} | undefined

async function effectiveModel(settings: Settings, key: string | undefined, regenerate: boolean) {
  if (settings.ttsModel) return settings.ttsModel.replace(/^models\//, '')
  if (!key && !settings.hasApiKey && !regenerate) {
    const lastModel = await readJson(automaticModelFile, '')
    if (lastModel) return lastModel
  }
  if (!key && !regenerate && cachedSpeechModel && Date.now() < cachedSpeechModel.expiresAt) {
    return cachedSpeechModel.model
  }
  try {
    const model = await selectSpeechModel(settings, key)
    if (!key) {
      cachedSpeechModel = {model, expiresAt: Date.now() + 5 * 60_000}
      await writeJson(automaticModelFile, model)
    }
    return model
  } catch (error) {
    if (!key && !regenerate && error instanceof ApiError && error.code === 'NETWORK_ERROR') {
      const lastModel = await readJson(automaticModelFile, '')
      if (lastModel) return lastModel
    }
    throw error
  }
}

export async function generateAudio(kind: AudioKind, text: string, settings: Settings, regenerate = false, key?: string) {
  const script = kind === 'answer'
    ? Array.from({length: settings.answerRepeat}, () => text.replace(/[。！？]$/u, '') + (settings.answerSuffix ? 'です。' : '。')).join(' ')
    : text
  const model = await effectiveModel(settings, key, regenerate)
  const id = createHash('sha256').update(JSON.stringify([
    1, kind, text, script, model, settings.voice, settings.voiceInstruction, settings.answerSuffix, settings.answerRepeat,
  ])).digest('hex')
  const pending = inFlight.get(id)
  if (pending) return pending
  const work = (async () => {
    if (settings.audioCacheEnabled && !regenerate) {
      const existing = await cachedAudio(kind, id)
      if (existing) return existing
    }
    const wave = await limit(async () => {
      const {bytes, mime} = await synthesize(settings, script, model, key)
      return toWave(bytes, mime)
    })
    const path = audioPath(kind, id)
    const entry = {id, kind, text, duration: wavDuration(wave), url: origin + '/api/audio/file/' + kind + '/' + id}
    await writeAtomic(path, wave)
    await writeJson(path + '.json', entry)
    return entry
  })()
  inFlight.set(id, work)
  try {
    return await work
  } finally {
    inFlight.delete(id)
  }
}

export async function listAudio() {
  const entries: AudioEntry[] = []
  for (const kind of ['question', 'answer'] as const) {
    const files = await readdir(resolve(audioDirectory, folders[kind])).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const file of files) {
      const id = file.replace(/\.wav$/, '')
      if (!cacheId.test(id)) continue
      const audio = await cachedAudio(kind, id)
      if (audio) entries.push(audio)
    }
  }
  return entries
}

export async function deleteAudio(id: string) {
  if (inFlight.has(id)) throw new ApiError(409, 'AUDIO_BUSY', 'Audio đang được tạo.')
  for (const kind of ['question', 'answer'] as const) {
    const path = audioPath(kind, id)
    await rm(path + '.json', {force: true})
    await rm(path, {force: true})
  }
}
