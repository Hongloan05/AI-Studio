import {mkdir, mkdtemp, open, rm} from 'node:fs/promises'
import type {FileHandle} from 'node:fs/promises'
import {endianness} from 'node:os'
import {dirname, extname, join, resolve} from 'node:path'
import {buildAudioTimeline} from '../../shared/audio-timeline.ts'
import type {AudioCue} from '../../shared/audio-timeline.ts'
import type {VideoProps} from '../../shared/contracts.ts'
import {audioPath} from '../audio.ts'
import {ApiError, dataDirectory, origin, rootDirectory} from '../core.ts'
import {runFfmpeg} from './ffmpeg.ts'

const sampleRate = 48_000
const channels = 2
const pcmSampleBytes = 2
const pcmFrameBytes = channels * pcmSampleBytes

interface DecodedSource {
  file: string
  frames: number
  dataOffset: number
}

function resolveAudioSource(source: string) {
  const path = source.startsWith(`${origin}/`) ? source.slice(origin.length) : source
  const asset = /^\/api\/assets\/([a-f0-9]{64}\.(?:wav|mp3|ogg))$/.exec(path)
  if (asset) return resolve(dataDirectory, 'assets', asset[1])

  const voice = /^\/api\/audio\/file\/(question|answer)\/([a-f0-9]{64})$/.exec(path)
  if (voice) return audioPath(voice[1] === 'question' ? 'question' : 'answer', voice[2])

  const sfx = /^\/sfx\/([a-z0-9-]+\.(?:mp3|wav|ogg))$/.exec(path)
  if (sfx) return resolve(rootDirectory, 'public', 'sfx', sfx[1])
  throw new ApiError(422, 'INVALID_AUDIO_SOURCE', 'Nguồn audio phải là tệp đã lưu trong Audio Library hoặc Templates.')
}

async function findDecodedAudio(file: string): Promise<DecodedSource> {
  const handle = await open(file, 'r')
  try {
    const {size} = await handle.stat()
    const header = Buffer.alloc(16)
    await readSamples(handle, header, 12, 0)
    const container = header.toString('ascii', 0, 4)
    if (!['RIFF', 'RF64'].includes(container) || header.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Định dạng WAV tạm không hợp lệ.')
    }

    let extendedDataSize = 0
    for (let position = 12; position + 8 <= size;) {
      await readSamples(handle, header, 8, position)
      const name = header.toString('ascii', 0, 4)
      const length = header.readUInt32LE(4)
      const dataOffset = position + 8
      if (name === 'ds64' && length >= 28) {
        await readSamples(handle, header, 16, dataOffset)
        extendedDataSize = Number(header.readBigUInt64LE(8))
      }
      if (name === 'data') {
        const dataSize = length === 0xFFFFFFFF ? extendedDataSize : length
        if (!dataSize || dataSize % pcmFrameBytes !== 0 || dataOffset + dataSize > size) break
        return {file, frames: dataSize / pcmFrameBytes, dataOffset}
      }
      position = dataOffset + length + (length % 2)
    }
    throw new Error('Không giải mã được mẫu âm thanh trong thư viện.')
  } finally {
    await handle.close()
  }
}

async function decodeSources(cues: AudioCue[], fps: number, scratch: string, signal: AbortSignal, progress: (value: number) => void) {
  const maxSeconds = new Map<string, number>()
  for (const cue of cues) {
    const current = (cue.endFrame - cue.startFrame) / fps
    maxSeconds.set(cue.source, Math.max(maxSeconds.get(cue.source) ?? 0, current))
  }
  const sourceList = [...maxSeconds]
  const decoded = new Map<string, DecodedSource>()
  const pending = new AbortController()
  const workerSignal = AbortSignal.any([signal, pending.signal])
  let index = 0
  const worker = async () => {
    while (index < sourceList.length) {
      workerSignal.throwIfAborted()
      const slot = index++
      const [source, seconds] = sourceList[slot]
      const original = resolveAudioSource(source)
      const extension = extname(original).slice(1)
      const file = join(scratch, `source-${slot}.wav`)
      await runFfmpeg([
        '-v', 'error', '-protocol_whitelist', 'file,pipe', '-f', extension, '-i', original,
        '-map', '0:a:0', '-t', seconds.toFixed(9), '-ac', String(channels), '-ar', String(sampleRate),
        '-c:a', 'pcm_s16le', '-rf64', 'auto', '-f', 'wav', '-n', file,
      ], workerSignal)
      decoded.set(source, await findDecodedAudio(file))
      progress(decoded.size / sourceList.length)
    }
  }
  const results = await Promise.allSettled(Array.from({length: Math.min(3, sourceList.length)}, () => worker().catch(error => {
    pending.abort(error)
    throw error
  })))
  const failed = results.find(result => result.status === 'rejected')
  if (failed) throw failed.reason
  return decoded
}

async function readSamples(file: FileHandle, bytes: Buffer, length: number, position: number) {
  let done = 0
  while (done < length) {
    const {bytesRead} = await file.read(bytes, done, length - done, position + done)
    if (bytesRead === 0) throw new Error('Tệp âm thanh tạm kết thúc sớm hơn dự kiến.')
    done += bytesRead
  }
}

async function mixTimeline(
  cues: AudioCue[], durationFrames: number, fps: number, decoded: Map<string, DecodedSource>,
  output: string, signal: AbortSignal, progress: (value: number) => void,
) {
  const frameToSample = (frame: number) => Math.round(frame * sampleRate / fps)
  const total = frameToSample(durationFrames)
  const tracks = cues.map((cue) => {
    const source = decoded.get(cue.source)!
    const start = frameToSample(cue.startFrame)
    const end = Math.min(frameToSample(cue.endFrame), cue.loop ? total : start + source.frames)
    return {source, start, end, volume: cue.volume, loop: cue.loop}
  }).filter(track => track.volume > 0 && track.end > track.start).sort((a, b) => a.start - b.start)

  const outputFile = await open(output, 'wx')
  const inputs = new Map<string, FileHandle>()
  const cachedPcm = new Map<string, Buffer>()
  const littleEndian = endianness() === 'LE'
  let cachedBytes = 0
  const maxCachedTrackBytes = 4 * 1024 * 1024
  const maxTotalCachedBytes = 32 * 1024 * 1024
  for (const source of decoded.values()) {
    const byteLength = source.frames * pcmFrameBytes
    if (byteLength <= maxCachedTrackBytes && cachedBytes + byteLength <= maxTotalCachedBytes) {
      const handle = await open(source.file, 'r')
      try {
        const bytes = Buffer.allocUnsafe(byteLength)
        await readSamples(handle, bytes, byteLength, source.dataOffset)
        cachedPcm.set(source.file, bytes)
        cachedBytes += byteLength
      } finally {
        await handle.close()
      }
    }
  }
  const block = new Float32Array(sampleRate * channels)
  const readBuffer = Buffer.alloc(block.length * pcmSampleBytes)
  const writeBuffer = Buffer.alloc(block.length * pcmSampleBytes)
  const readView = littleEndian ? new Int16Array(readBuffer.buffer, readBuffer.byteOffset, block.length) : null
  const writeView = littleEndian ? new Int16Array(writeBuffer.buffer, writeBuffer.byteOffset, block.length) : null
  let active: typeof tracks = []
  let next = 0
  try {
    for (let offset = 0; offset < total; offset += sampleRate) {
      signal.throwIfAborted()
      const end = Math.min(offset + sampleRate, total)
      const count = (end - offset) * channels
      block.fill(0, 0, count)
      active = active.filter(track => track.end > offset)
      while (next < tracks.length && tracks[next].start < end) active.push(tracks[next++])

      for (const track of active) {
        const cached = cachedPcm.get(track.source.file)
        let file = cached ? undefined : inputs.get(track.source.file)
        if (!cached && !file) {
          file = await open(track.source.file, 'r')
          inputs.set(track.source.file, file)
        }
        let position = Math.max(offset, track.start)
        const stop = Math.min(end, track.end)
        while (position < stop) {
          const elapsed = position - track.start
          const sourceOffset = track.loop ? elapsed % track.source.frames : elapsed
          const frames = Math.min(stop - position, track.source.frames - sourceOffset)
          const destination = (position - offset) * channels
          const samples = frames * channels
          if (cached && littleEndian) {
            const byteOffset = cached.byteOffset + sourceOffset * pcmFrameBytes
            if (byteOffset % 2 === 0) {
              const sourceView = new Int16Array(cached.buffer, byteOffset, samples)
              for (let sample = 0; sample < samples; sample++) {
                block[destination + sample] += sourceView[sample] * track.volume
              }
            } else {
              for (let sample = 0; sample < samples; sample++) {
                block[destination + sample] += cached.readInt16LE(sourceOffset * pcmFrameBytes + sample * pcmSampleBytes) * track.volume
              }
            }
          } else {
            if (cached) {
              cached.copy(readBuffer, 0, sourceOffset * pcmFrameBytes, (sourceOffset + frames) * pcmFrameBytes)
            } else {
              await readSamples(file!, readBuffer, frames * pcmFrameBytes, track.source.dataOffset + sourceOffset * pcmFrameBytes)
            }
            if (readView) {
              for (let sample = 0; sample < samples; sample++) {
                block[destination + sample] += readView[sample] * track.volume
              }
            } else {
              for (let sample = 0; sample < samples; sample++) {
                block[destination + sample] += readBuffer.readInt16LE(sample * pcmSampleBytes) * track.volume
              }
            }
          }
          position += frames
        }
      }

      if (writeView) {
        for (let sample = 0; sample < count; sample++) {
          const v = Math.round(block[sample])
          writeView[sample] = v > 32767 ? 32767 : v < -32768 ? -32768 : v
        }
      } else {
        for (let sample = 0; sample < count; sample++) {
          const outputSample = Math.min(32767, Math.max(-32768, Math.round(block[sample])))
          writeBuffer.writeInt16LE(outputSample, sample * pcmSampleBytes)
        }
      }
      const length = count * pcmSampleBytes
      const {bytesWritten} = await outputFile.write(writeBuffer, 0, length)
      if (bytesWritten !== length) throw new Error('Không ghi đủ dữ liệu âm thanh tạm.')
      progress(end / total)
    }
  } finally {
    await Promise.all([outputFile.close(), ...[...inputs.values()].map(file => file.close())])
  }
}

export async function muxVideoAudio(
  silentMp4: string, video: VideoProps, outputPath: string, signal: AbortSignal, onProgress?: (value: number) => void,
): Promise<void> {
  signal.throwIfAborted()
  const {cues, durationFrames} = buildAudioTimeline(video)
  const fps = video.config.fps
  const duration = durationFrames / fps
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Video cần timeline hợp lệ trước khi ghép âm thanh.')
  if (resolve(silentMp4) === resolve(outputPath)) throw new Error('Tệp MP4 đầu vào và tệp xuất phải khác nhau.')
  const parent = dirname(resolve(outputPath))
  await mkdir(parent, {recursive: true})
  if (!cues.length) {
    await runFfmpeg(['-v', 'error', '-i', silentMp4, '-map', '0:v:0', '-c:v', 'copy', '-movflags', '+faststart', '-n', outputPath], signal)
    onProgress?.(1)
    return
  }

  const scratch = await mkdtemp(join(parent, '.kanji-audio-'))
  try {
    const mixed = join(scratch, 'mix.pcm')
    const sources = await decodeSources(cues, fps, scratch, signal, value => onProgress?.(value * 0.2))
    await mixTimeline(cues, durationFrames, fps, sources, mixed, signal, value => onProgress?.(0.2 + value * 0.65))
    await runFfmpeg([
      '-v', 'error', '-progress', 'pipe:1', '-i', silentMp4,
      '-f', 's16le', '-ar', String(sampleRate), '-ac', String(channels), '-i', mixed,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k',
      '-movflags', '+faststart', '-n', outputPath,
    ], signal, line => {
      if (!line.startsWith('out_time_us=')) return
      const fraction = Number(line.slice('out_time_us='.length)) / (duration * 1_000_000)
      if (Number.isFinite(fraction)) onProgress?.(0.85 + Math.max(0, Math.min(0.14, fraction * 0.14)))
    })
  } finally {
    if (dirname(scratch) === parent) await rm(scratch, {recursive: true, force: true, maxRetries: 3})
  }
  signal.throwIfAborted()
  onProgress?.(1)
}
