import {createHash} from 'node:crypto'
import {readdir, readFile, rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import type {AudioEntry, Settings} from '../shared/contracts.ts'
import {isFallbackableGeminiError, quotaWithModelDetails, speechCandidates, synthesize} from './ai/gemini.ts'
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
  if (active < 1) active++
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

export function repeatWaveWithGap(wav: Buffer, repeat: number, gapSeconds: number) {
  if (repeat <= 1) return wav
  const {channels, sampleRate, blockAlign, bitsPerSample, pcm} = parsePcmWave(wav)
  const clampedGap = Math.max(0, Math.min(10, Number.isFinite(gapSeconds) ? gapSeconds : 0))
  const gapFrames = Math.round(clampedGap * sampleRate)
  const silence = Buffer.alloc(gapFrames * blockAlign, bitsPerSample === 8 ? 0x80 : 0)

  const segments: Buffer[] = []
  for (let i = 0; i < repeat; i++) {
    segments.push(pcm)
    if (i + 1 < repeat && silence.length > 0) segments.push(silence)
  }
  return wrapPcmWave(channels, sampleRate, blockAlign, bitsPerSample, segments)
}

function parsePcmWave(wav: Buffer) {
  wavDuration(wav)
  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let blockAlign = 0
  let bitsPerSample = 0
  const dataChunks: Buffer[] = []

  for (let cursor = 12; cursor + 8 <= wav.length;) {
    const type = wav.toString('ascii', cursor, cursor + 4)
    const size = wav.readUInt32LE(cursor + 4)
    const content = cursor + 8
    if (content + size > wav.length) throw badAudio()
    if (type === 'fmt ' && size >= 16) {
      audioFormat = wav.readUInt16LE(content)
      channels = wav.readUInt16LE(content + 2)
      sampleRate = wav.readUInt32LE(content + 4)
      blockAlign = wav.readUInt16LE(content + 12)
      bitsPerSample = wav.readUInt16LE(content + 14)
    } else if (type === 'data' && size > 0) {
      dataChunks.push(wav.subarray(content, content + size))
    }
    cursor = content + size + (size % 2)
  }

  if (audioFormat !== 1 || !channels || !sampleRate || !blockAlign || !bitsPerSample || !dataChunks.length) {
    throw badAudio()
  }
  return {channels, sampleRate, blockAlign, bitsPerSample, pcm: Buffer.concat(dataChunks)}
}

function wrapPcmWave(channels: number, sampleRate: number, blockAlign: number, bitsPerSample: number, pcmSegments: Buffer[]) {
  const totalBytes = pcmSegments.reduce((sum, segment) => sum + segment.length, 0)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + totalBytes, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * blockAlign, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36)
  header.writeUInt32LE(totalBytes, 40)
  return Buffer.concat([header, ...pcmSegments])
}

/** Trims excess dead silence (>60ms) at leading/trailing edges of synthesized 16-bit TTS WAVs. */
export function trimWaveSilence(wav: Buffer) {
  const parsed = parsePcmWave(wav)
  if (parsed.bitsPerSample !== 16) return wav
  const {channels, sampleRate, blockAlign, bitsPerSample, pcm} = parsed
  const totalFrames = Math.floor(pcm.length / blockAlign)
  const threshold = 180
  let first = -1
  let last = -1
  for (let frame = 0; frame < totalFrames; frame++) {
    const base = frame * blockAlign
    let loud = false
    for (let ch = 0; ch < channels; ch++) {
      if (Math.abs(pcm.readInt16LE(base + ch * 2)) > threshold) {
        loud = true
        break
      }
    }
    if (loud) {
      if (first < 0) first = frame
      last = frame
    }
  }
  if (first < 0) return wav
  const padFrames = Math.round(sampleRate * 0.03)
  const startFrame = Math.max(0, first - padFrames)
  const endFrame = Math.min(totalFrames, last + 1 + padFrames)
  const trimmedFrames = startFrame + (totalFrames - endFrame)
  if (trimmedFrames <= Math.round(sampleRate * 0.06)) return wav
  return wrapPcmWave(channels, sampleRate, blockAlign, bitsPerSample, [pcm.subarray(startFrame * blockAlign, endFrame * blockAlign)])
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

async function effectiveSpeechModels(settings: Settings, key: string | undefined, regenerate: boolean) {
  if (settings.ttsModel) return [settings.ttsModel.replace(/^models\//, '')]
  if (!key && !settings.hasApiKey && !regenerate) {
    const lastModel = await readJson(automaticModelFile, '')
    if (lastModel) return [lastModel]
  }
  try {
    const candidates = await speechCandidates(settings, key)
    if (!key && !regenerate && cachedSpeechModel && Date.now() < cachedSpeechModel.expiresAt && candidates.includes(cachedSpeechModel.model)) {
      return [cachedSpeechModel.model, ...candidates.filter((model) => model !== cachedSpeechModel!.model)]
    }
    if (!key && candidates[0]) {
      cachedSpeechModel = {model: candidates[0], expiresAt: Date.now() + 5 * 60_000}
      await writeJson(automaticModelFile, candidates[0])
    }
    return candidates
  } catch (error) {
    if (!key && !regenerate && error instanceof ApiError && error.code === 'NETWORK_ERROR') {
      const lastModel = await readJson(automaticModelFile, '')
      if (lastModel) return [lastModel]
    }
    throw error
  }
}

export async function generateAudio(kind: AudioKind, text: string, settings: Settings, regenerate = false, key?: string) {
  const singlePhrase = kind === 'answer'
    ? text.replace(/[。！？]$/u, '') + (settings.answerSuffix ? 'です。' : '。')
    : text
  const repeat = kind === 'answer' ? Math.max(1, settings.answerRepeat) : 1
  const gapSeconds = repeat > 1 ? Math.max(0, Math.min(10, settings.answerRepeatGapSeconds ?? 0.5)) : 0
  const gapMs = Math.round(gapSeconds * 1000)

  const models = await effectiveSpeechModels(settings, key, regenerate)
  const audioId = (model: string, r = repeat, gMs = gapMs) => createHash('sha256').update(JSON.stringify(
    r <= 1
      ? [1, kind, text, singlePhrase, model, settings.voice, settings.voiceInstruction, settings.answerSuffix, 1]
      : [2, kind, text, singlePhrase, model, settings.voice, settings.voiceInstruction, settings.answerSuffix, r, gMs],
  )).digest('hex')

  const primaryId = audioId(models[0])
  const pending = inFlight.get(primaryId)
  if (pending) return pending
  const work = (async () => {
    if (settings.audioCacheEnabled && !regenerate) {
      for (const model of models) {
        const existing = await cachedAudio(kind, audioId(model))
        if (existing) return existing
      }
    }

    let base: {model: string; wave: Buffer} | undefined
    if (repeat > 1 && settings.audioCacheEnabled && !regenerate) {
      for (const model of models) {
        const baseId = audioId(model, 1, 0)
        const cachedBase = await cachedAudio(kind, baseId)
        if (cachedBase) {
          base = {model, wave: await readFile(audioPath(kind, baseId))}
          break
        }
      }
    }

    if (!base) {
      base = await limit(async () => {
        const automatic = !settings.ttsModel && models.length > 1
        const attempted: string[] = []
        for (const [index, model] of models.entries()) {
          attempted.push(model)
          try {
            const {bytes, mime} = await synthesize(settings, singlePhrase, model, key, undefined, index + 1 < models.length && automatic ? 1 : undefined)
            return {model, wave: trimWaveSilence(toWave(bytes, mime))}
          } catch (error) {
            if (automatic && isFallbackableGeminiError(error) && index + 1 < models.length) continue
            if (!key && error instanceof ApiError && error.code === 'QUOTA_EXCEEDED') {
              cachedSpeechModel = undefined
            }
            throw quotaWithModelDetails(error, 'TTS', attempted)
          }
        }
        throw new ApiError(502, 'TTS_FAILED', 'TTS generation failed.')
      })
      if (!key && !settings.ttsModel) {
        cachedSpeechModel = {model: base.model, expiresAt: Date.now() + 5 * 60_000}
        await writeJson(automaticModelFile, base.model)
      }
      if (repeat > 1) {
        const baseId = audioId(base.model, 1, 0)
        const baseFile = audioPath(kind, baseId)
        const baseEntry = {id: baseId, kind, text, duration: wavDuration(base.wave), url: origin + '/api/audio/file/' + kind + '/' + baseId}
        await writeAtomic(baseFile, base.wave)
        await writeJson(baseFile + '.json', baseEntry)
      }
    }

    const finalWave = repeat > 1 ? repeatWaveWithGap(base.wave, repeat, gapSeconds) : base.wave
    const id = audioId(base.model)
    const path = audioPath(kind, id)
    const entry = {id, kind, text, duration: wavDuration(finalWave), url: origin + '/api/audio/file/' + kind + '/' + id}
    await writeAtomic(path, finalWave)
    await writeJson(path + '.json', entry)
    return entry
  })()
  inFlight.set(primaryId, work)
  try {
    return await work
  } finally {
    inFlight.delete(primaryId)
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
