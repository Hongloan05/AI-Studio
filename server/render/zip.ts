import { createReadStream, createWriteStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { crc32 } from 'node:zlib'

export interface ZipInput {
  name: string
  path: string
}

interface CentralEntry {
  nameBuf: Buffer
  crc: number
  size: number
  offset: number
  dosTime: number
  dosDate: number
}

const MAX_ZIP32 = 0xffff_ffff

function toDosTimestamp(date: Date) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()))
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f)
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)
  return { dosTime, dosDate }
}

function writeBuffer(stream: NodeJS.WritableStream, buffer: Buffer, signal?: AbortSignal) {
  signal?.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      stream.off('drain', onDrain)
      reject(error)
    }
    const onDrain = () => {
      stream.off('error', onError)
      resolve()
    }
    stream.once('error', onError)
    if (stream.write(buffer)) {
      stream.off('error', onError)
      resolve()
    } else {
      stream.once('drain', onDrain)
    }
  })
}

async function computeFileCrc32(filePath: string, signal?: AbortSignal) {
  let value = 0
  const stream = createReadStream(filePath)
  try {
    for await (const chunk of stream) {
      signal?.throwIfAborted()
      value = crc32(chunk as Buffer, value)
    }
    return value >>> 0
  } finally {
    stream.destroy()
  }
}

export interface ZipOptions {
  preserveSubdirs?: boolean
}

export async function createZipArchive(inputs: ZipInput[], destinationPath: string, signal?: AbortSignal, options?: ZipOptions) {
  if (!inputs.length) throw new Error('Không có tệp video để nén vào tệp ZIP.')
  signal?.throwIfAborted()
  const out = createWriteStream(destinationPath)
  const centralEntries: CentralEntry[] = []
  const usedNames = new Set<string>()
  let offset = 0

  try {
    for (let index = 0; index < inputs.length; index++) {
      const item = inputs[index]
      signal?.throwIfAborted()
      const info = await stat(item.path)
      if (!info.isFile()) throw new Error(`Không tìm thấy tệp video: ${item.name}`)
      if (info.size > MAX_ZIP32) throw new Error(`Tệp ${item.name} vượt quá giới hạn 4GB của định dạng ZIP tiêu chuẩn.`)
      let safeName = options?.preserveSubdirs
        ? item.name.replace(/\\/g, '/').split('/').filter(seg => seg && seg !== '.' && seg !== '..').join('/')
        : path.basename(item.name).replace(/[\\/]/g, '_')
      if (!safeName) safeName = `video_${index + 1}.mp4`
      if (usedNames.has(safeName)) safeName = options?.preserveSubdirs ? `${safeName}_${index + 1}` : `${index + 1}_${safeName}`
      usedNames.add(safeName)
      const nameBuf = Buffer.from(safeName, 'utf8')
      const crc = await computeFileCrc32(item.path, signal)
      const { dosTime, dosDate } = toDosTimestamp(info.mtime)

      if (offset + 30 + nameBuf.length + info.size > MAX_ZIP32) {
        throw new Error('Tổng dung lượng tệp ZIP vượt quá 4GB.')
      }

      const localHeader = Buffer.alloc(30)
      localHeader.writeUInt32LE(0x04034b50, 0)
      localHeader.writeUInt16LE(20, 4)
      localHeader.writeUInt16LE(0x0800, 6)
      localHeader.writeUInt16LE(0, 8)
      localHeader.writeUInt16LE(dosTime, 10)
      localHeader.writeUInt16LE(dosDate, 12)
      localHeader.writeUInt32LE(crc, 14)
      localHeader.writeUInt32LE(info.size, 18)
      localHeader.writeUInt32LE(info.size, 22)
      localHeader.writeUInt16LE(nameBuf.length, 26)
      localHeader.writeUInt16LE(0, 28)

      await writeBuffer(out, localHeader, signal)
      await writeBuffer(out, nameBuf, signal)

      const readStream = createReadStream(item.path)
      try {
        for await (const chunk of readStream) {
          await writeBuffer(out, chunk as Buffer, signal)
        }
      } finally {
        readStream.destroy()
      }

      centralEntries.push({ nameBuf, crc, size: info.size, offset, dosTime, dosDate })
      offset += 30 + nameBuf.length + info.size
    }

    const centralOffset = offset
    let centralSize = 0
    for (const entry of centralEntries) {
      const centralHeader = Buffer.alloc(46)
      centralHeader.writeUInt32LE(0x02014b50, 0)
      centralHeader.writeUInt16LE(20, 4)
      centralHeader.writeUInt16LE(20, 6)
      centralHeader.writeUInt16LE(0x0800, 8)
      centralHeader.writeUInt16LE(0, 10)
      centralHeader.writeUInt16LE(entry.dosTime, 12)
      centralHeader.writeUInt16LE(entry.dosDate, 14)
      centralHeader.writeUInt32LE(entry.crc, 16)
      centralHeader.writeUInt32LE(entry.size, 20)
      centralHeader.writeUInt32LE(entry.size, 24)
      centralHeader.writeUInt16LE(entry.nameBuf.length, 28)
      centralHeader.writeUInt16LE(0, 30)
      centralHeader.writeUInt16LE(0, 32)
      centralHeader.writeUInt16LE(0, 34)
      centralHeader.writeUInt16LE(0, 36)
      centralHeader.writeUInt32LE(0, 38)
      centralHeader.writeUInt32LE(entry.offset, 42)
      await writeBuffer(out, centralHeader, signal)
      await writeBuffer(out, entry.nameBuf, signal)
      centralSize += 46 + entry.nameBuf.length
    }

    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(centralEntries.length, 8)
    eocd.writeUInt16LE(centralEntries.length, 10)
    eocd.writeUInt32LE(centralSize, 12)
    eocd.writeUInt32LE(centralOffset, 16)
    eocd.writeUInt16LE(0, 20)
    await writeBuffer(out, eocd, signal)

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        out.off('finish', onFinish)
        reject(error)
      }
      const onFinish = () => {
        out.off('error', onError)
        resolve()
      }
      out.once('error', onError)
      out.once('finish', onFinish)
      out.end()
    })
  } catch (error) {
    out.destroy()
    await rm(destinationPath, { force: true }).catch(() => undefined)
    throw error
  }
}
